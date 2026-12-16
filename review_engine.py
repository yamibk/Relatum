"""Offline memory model and independent practice sessions."""
import json
import heapq
import math
import random
import re
import uuid
from datetime import datetime, timedelta


# FSRS-6, 21 default weights, fixed for reproducible scheduling.
W = (.212, 1.2931, 2.3065, 8.2956, 6.4133, .8334, 3.0194, .001,
     1.8722, .1666, .796, 1.4835, .0614, .2629, 1.6483, .6014,
     1.8729, .5425, .0912, .0658, .1542)
FACTOR = .9 ** (-1 / W[20]) - 1
RATINGS = ('forgot', 'vague', 'remembered', 'easy')


def recall(stability, days):
    return (1 + FACTOR * days / max(.001, stability)) ** -W[20]


def predict(stability, difficulty, days, grade, retention=.9, decay=W[20]):
    s, d, g = stability, difficulty, grade
    if not s:
        s = W[g-1]
        d = W[4] + 1 - math.exp(W[5] * (g-1))
    else:
        r = (1+(.9**(-1/decay)-1)*days/s)**-decay
        if days == 0:
            change = math.exp(W[17]*(g-3+W[18])) * s ** -W[19]
            s *= max(1 if g > 1 else 0, change)
        elif g == 1:
            s = min(s / math.exp(W[17]*W[18]),
                    W[11]*d**-W[12]*((s+1)**W[13]-1)*math.exp(W[14]*(1-r)))
        else:
            bonus = W[15] if g == 2 else W[16] if g == 4 else 1
            s *= 1 + math.exp(W[8])*(11-d)*s**-W[9]*math.expm1(W[10]*(1-r))*bonus
        d = (1-W[7])*(d-W[6]*(g-3)*(10-d)/9) + W[7]*(W[4]+1-math.exp(W[5]*3))
    s = max(.001, s)
    interval = round(s*(retention**(-1/decay)-1)/(.9**(-1/decay)-1))
    return s, min(10, max(1, d)), 0 if g == 1 else min(3650, max(1, interval))


def migrate(db):
    if db.execute('PRAGMA user_version').fetchone()[0]>=6:
        return
    for sql in (
        """CREATE TABLE IF NOT EXISTS review_memory(
           card_id TEXT PRIMARY KEY REFERENCES review_cards ON DELETE CASCADE,
           stability REAL, difficulty REAL, ready TEXT DEFAULT '', flagged INTEGER DEFAULT 0,
           held TEXT DEFAULT '',legacy INTEGER DEFAULT 0)""",
        """CREATE TABLE IF NOT EXISTS review_sessions(
           id TEXT PRIMARY KEY, scope TEXT, day TEXT, kind TEXT, queue TEXT, started TEXT)""",
        """CREATE TABLE IF NOT EXISTS review_practice(
           session TEXT, card_id TEXT, rating TEXT, at TEXT, elapsed INTEGER,
           PRIMARY KEY(session,card_id))""",
        "CREATE INDEX IF NOT EXISTS practice_time ON review_practice(at,card_id)",
        "CREATE INDEX IF NOT EXISTS review_card_history ON review_events(card_id,id)",
        """CREATE TABLE IF NOT EXISTS review_undo(
           event INTEGER PRIMARY KEY, request TEXT UNIQUE, snapshot TEXT, elapsed INTEGER)""",
        """CREATE TABLE IF NOT EXISTS review_notes(
           id TEXT PRIMARY KEY, kind TEXT, prompt TEXT, answer TEXT, options TEXT, source TEXT)""",
        """CREATE TABLE IF NOT EXISTS review_variants(
           card_id TEXT PRIMARY KEY REFERENCES review_cards ON DELETE CASCADE,
           note TEXT REFERENCES review_notes, variant TEXT, UNIQUE(note,variant))""",
        """CREATE TRIGGER IF NOT EXISTS review_note_cleanup AFTER DELETE ON review_variants
           BEGIN DELETE FROM review_notes WHERE id=OLD.note AND NOT EXISTS
           (SELECT 1 FROM review_variants WHERE note=OLD.note); END""",
        """CREATE TABLE IF NOT EXISTS review_policy(
           id INTEGER PRIMARY KEY, new_limit INTEGER DEFAULT 20, retention REAL DEFAULT .9,
           decay REAL DEFAULT .1542)""",
        """CREATE TABLE IF NOT EXISTS review_goals(task TEXT PRIMARY KEY,
           deck TEXT REFERENCES review_decks(id) ON DELETE CASCADE)""",
        "INSERT OR IGNORE INTO review_policy(id) VALUES(1)",
        "PRAGMA user_version=6"
    ):
        db.execute(sql)
    # Replay known ratings without changing existing due dates, IDs or receipts.
    db.execute("""INSERT OR IGNORE INTO review_notes(id,kind,prompt,answer,options,source)
        SELECT id,card_type,prompt,answer,'','' FROM review_cards
        WHERE id NOT IN (SELECT card_id FROM review_variants)""")
    db.execute("""INSERT OR IGNORE INTO review_variants SELECT id,id,'front' FROM review_cards
        WHERE id NOT IN (SELECT card_id FROM review_variants)""")
    previous=None
    last=None
    for key,stamp,rating in db.execute("""SELECT e.card_id,e.reviewed_at,e.rating
        FROM review_events e JOIN review_cards c ON c.id=e.card_id ORDER BY e.card_id,e.id"""):
        if rating not in RATINGS:
            continue
        try:
            when=datetime.fromisoformat(stamp).replace(tzinfo=None)
        except ValueError:
            continue
        if previous!=key:
            previous,last,s,d=key,None,0,5
        days=max(0,(when-last).days) if last else 0
        s,d,_=predict(s,d,days,RATINGS.index(rating)+1)
        last=when
        db.execute("""INSERT INTO review_memory(card_id,stability,difficulty) VALUES(?,?,?)
            ON CONFLICT(card_id) DO UPDATE SET stability=excluded.stability,difficulty=excluded.difficulty""",
            (key,s,d))
    db.execute("""UPDATE review_memory SET legacy=1 WHERE card_id IN (
        SELECT p.card_id FROM review_daily_progress p WHERE needs_relearning=1 AND completed=0
        AND review_day=(SELECT MAX(q.review_day) FROM review_daily_progress q WHERE q.card_id=p.card_id))""")


def memory(row, now):
    days = max(0, (now - datetime.fromisoformat(row['last_reviewed_at'] or now.isoformat())).days)
    s = row['stability'] or ((.212, 1, 3, 7, 16, 35)[row['level']] if row['review_count'] else 0)
    return s, row['difficulty'] or 5, days


def select_group(rows, now, size, previous='', rng=random):
    """Sample without replacement. Prefer unused cards before recycling recent groups."""
    candidates = {}
    for row in rows:
        s, d, days = memory(row, now)
        r = recall(s, days)
        errors = row['errors'] or 0
        weak = .4*(1-r)+.2/(1+s)+.15*(d-1)/9+.15*row['failure']+.1*row['last_failed']
        ahead = (datetime.fromisoformat(row['due_on'] or now.isoformat()).date()-now.date()).days
        candidates[row['id']] = (row['recent'] or 0, weak, 1/(1+ahead) if 0 <= ahead <= 7 else 0,
                                 errors+row['flagged']*2, r, days, row['family'] or row['id'])
    mature = all(v[4] >= .95 and not v[3] for v in candidates.values())
    n = min(size, len(candidates))
    slots = [5 if i % 2 == 0 else -1 for i in range(n)] if mature else [
        1 if i < round(.4*n) else 2 if i < round(.65*n) else 3 if i < round(.8*n) else -1
        for i in range(n)]
    rng.shuffle(slots)
    if len(candidates)>max(400,8*n):
        # Keep the best n+1 per category. Exponential races give weighted
        # permutations without running a full weighted scan for every draw.
        pools = {}
        for slot in set(slots) | {-1}:
            def priority(k):
                row=candidates[k]
                if slot==5:
                    return row[0], -row[5], rng.random()
                weight=row[slot] if slot>0 else 1
                return row[0], rng.expovariate(weight) if weight else math.inf
            pools[slot]=heapq.nsmallest(n+1,candidates,key=priority)
        result=[]
        used=set()
        for slot in slots:
            options=[k for k in pools[slot] if k not in used and k!=previous]
            fallback=[k for k in pools[-1] if k not in used and k!=previous]
            if slot in (2,3) and not candidates[options[0]][slot]:
                options=fallback
            first=options[0]
            if previous in candidates and candidates[first][6]==candidates[previous][6]:
                first=next((k for k in options if candidates[k][6]!=candidates[previous][6]),first)
            previous=first
            result.append(first)
            used.add(first)
        return result
    result = []
    family = None
    for slot in slots:
        ids = [k for k in candidates if k != previous] or list(candidates)
        oldest = min(candidates[k][0] for k in ids)
        ids = [k for k in ids if candidates[k][0] == oldest]
        ids = [k for k in ids if candidates[k][6]!=family] or ids
        if slot == 5:
            previous = max(ids, key=lambda k: (candidates[k][5], rng.random()))
        else:
            weights = [candidates[k][slot] for k in ids] if slot > 0 else None
            previous = rng.choices(ids, weights=weights if weights and sum(weights) else None)[0]
        family = candidates.pop(previous)[6]
        result.append(previous)
    return result


def policy(db, day):
    limit, retention = db.execute("SELECT new_limit,retention FROM review_policy WHERE id=1").fetchone()
    used = db.execute("""SELECT COUNT(*) FROM review_events e WHERE reviewed_at>=?
        AND card_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM review_events p
        WHERE p.card_id=e.card_id AND p.id<e.id)""", (day,)).fetchone()[0]
    return max(0, limit-used), retention


def enrich(db, cards, now):
    if not cards:
        return cards
    retention,decay = db.execute('SELECT retention,decay FROM review_policy').fetchone()
    by_id = {c['id']: c for c in cards}
    ids = list(by_id)
    for i in range(0, len(ids), 400):
        batch = ids[i:i+400]
        for row in db.execute("""SELECT c.id,c.review_count,c.last_reviewed_at,c.level,m.*,
            n.id AS family,n.kind,n.prompt AS original,n.answer AS solution,n.options,n.source
            FROM review_cards c LEFT JOIN review_memory m ON m.card_id=c.id
            LEFT JOIN review_variants v ON v.card_id=c.id LEFT JOIN review_notes n ON n.id=v.note
            WHERE c.id IN (""" + ','.join('?' for _ in batch) + ')', batch):
            card = by_id[row['id']]
            card['flagged'] = bool(row['flagged'])
            card['legacy'] = bool(row['legacy'])
            if row['kind']:
                card.update(family=row['family'], original=row['original'], solution=row['solution'],
                            options=row['options'], source=row['source'])
            if 'dailyReview' in card:
                state = memory(row, now)
                card['intervals'] = [predict(*state, g, retention,decay)[2] for g in range(1,5)]
    return cards


def variants(db, raw, card_id, now, tags, replace_tags):
    card = db.execute('SELECT * FROM review_cards WHERE id=?', (card_id,)).fetchone()
    kind = raw.get('type','basic')
    if 'type' not in raw and card['card_type']!='basic':
        raise ValueError('请使用支持此题型的卡片编辑器')
    q, a = card['prompt'], card['answer']
    options = str(raw.get('options') or '').strip().replace('\r\n','\n')
    source = str(raw.get('source') or '')[:2048]
    if kind not in ('basic','reverse','cloze','single','multiple','boolean','input','order','mask'):
        raise ValueError('未知题型')
    if kind not in ('single','multiple','order','mask'):
        options=''
    if len(options) > (2000000 if kind=='mask' else 50000):
        raise ValueError('题目素材过大')
    parts = {'front': (q, a)}
    if kind == 'reverse':
        if not a or len(a)>12000:
            raise ValueError('请填写适合作为反向问题的答案')
        parts['back'] = (a, q)
    if kind == 'cloze':
        pattern = re.compile(r'\{\{c(\d+)::([^{}]+)\}\}')
        groups = list(dict.fromkeys(pattern.findall(q)))
        if not groups or len(groups)>50:
            raise ValueError('请使用 {{c1::内容}} 标记 1–50 处填空')
        parts = {key: (pattern.sub(lambda m: '［…］' if m[1]==key else m[2],q),
                       pattern.sub(r'\2',q)+'\n'+a) for key,_ in groups}
    if kind == 'boolean':
        options = '正确\n错误'
    if kind in ('single','multiple','boolean','order'):
        choices = options.splitlines()
        if not 2 <= len(choices) <= 50 or len(set(choices)) != len(choices) or '' in choices:
            raise ValueError('请填写 2–50 个不同选项，每行一个')
        if kind == 'order':
            parts['front'] = (q, options)
        elif not a or not set(a.splitlines()) <= set(choices) or (kind!='multiple' and '\n' in a):
            raise ValueError('答案应与选项文字一致，多选每行一个答案')
    if kind == 'mask' and not re.fullmatch(r'data:image/png;base64,[a-zA-Z0-9+/=]+\|[0-9.,]+', options):
        raise ValueError('请选取图片并框出遮挡区域')
    old = db.execute("""SELECT v.note,n.kind,n.prompt,n.source FROM review_variants v
        JOIN review_notes n ON v.note=n.id WHERE v.card_id=?""",(card_id,)).fetchone()
    note = old[0] if old else uuid.uuid4().hex
    existing = dict(db.execute('SELECT variant,card_id FROM review_variants WHERE note=?',(note,)))
    if old and 'source' not in raw:
        source=old['source']
    prior=set()
    if old and old['kind']==kind:
        if kind=='cloze':
            prior={m[1] for m in pattern.finditer(old['prompt'])}
        elif kind=='reverse':
            prior={'front','back'}
    if len(existing)==1 and not existing.keys() & parts.keys():
        key=next(iter(parts))
        db.execute('UPDATE review_variants SET variant=? WHERE card_id=?',(key,card_id))
        existing={key:card_id}
    removed=[key for key in existing if key not in parts]
    if removed:
        if card_id in [existing[k] for k in removed]:
            raise ValueError('请从需要保留的卡片编辑此题，或直接删除当前卡片')
        if raw.get('confirmVariants')!=sorted(existing[k] for k in removed):
            raise VariantConfirmation(sorted(existing[k] for k in removed))
        db.executemany('DELETE FROM review_cards WHERE id=?',[(existing[k],) for k in removed])
    db.execute("""INSERT INTO review_notes VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        kind=excluded.kind,prompt=excluded.prompt,answer=excluded.answer,
        options=excluded.options,source=excluded.source""",(note,kind,q,a,options,source))
    for i,(key,(prompt,answer)) in enumerate(parts.items()):
        if key in prior and key not in existing:
            # An explicitly deleted sibling must not reappear on an unrelated edit.
            continue
        target = existing.get(key) or (card_id if not existing and not i else 'rc_'+uuid.uuid4().hex)
        if target!=card_id and key not in existing:
            db.execute("""INSERT INTO review_cards(id,prompt,notes,status,created_at,updated_at,deck_id,due_on)
                VALUES(?,?,?,?,?,?,?,?)""",(target,prompt,card['notes'],card['status'],now,now,card['deck_id'],now[:10]))
            replace_tags(db,target,tags)
        db.execute('UPDATE review_cards SET card_type=?,prompt=?,answer=?,updated_at=? WHERE id=?',
                   (kind,prompt,answer,now,target))
        db.execute('INSERT OR IGNORE INTO review_variants VALUES(?,?,?)',(target,note,key))


class VariantConfirmation(ValueError):
    def __init__(self, ids):
        super().__init__('删除派生卡需要确认')
        self.ids=ids


def schedule(db, row, now, rating, daily):
    key = row['id']
    old = db.execute('SELECT * FROM review_memory WHERE card_id=?',(key,)).fetchone()
    if old and old['ready']>now.isoformat():
        raise ValueError('尚未到补练时间')
    available, retention = policy(db, now.date().isoformat())
    if not row['review_count'] and not available:
        raise ValueError('今日新卡已达上限')
    state = memory({**dict(row), **(dict(old) if old else dict(stability=None,difficulty=None))},now)
    decay = db.execute('SELECT decay FROM review_policy').fetchone()[0]
    s,d,days = predict(*state,RATINGS.index(rating)+1,retention,decay)
    ready = (now+timedelta(minutes=10)).isoformat() if not days else ''
    db.execute("""INSERT INTO review_memory(card_id,stability,difficulty,ready) VALUES(?,?,?,?)
        ON CONFLICT(card_id) DO UPDATE SET stability=excluded.stability,
        difficulty=excluded.difficulty,ready=excluded.ready""",(key,s,d,ready))
    before = {k:row[k] for k in ('id','level','due_on','review_count','last_reviewed_at')}
    before.update(memory=dict(old) if old else None, daily=dict(daily) if daily else None)
    return days, json.dumps(before)


def undo(db, request):
    record = db.execute("""SELECT * FROM review_undo WHERE request=? AND event=
        (SELECT MAX(id) FROM review_events)""",(request,)).fetchone()
    if not record or not record['snapshot']:
        raise ValueError('只能撤销最近一次评分')
    state = json.loads(record['snapshot'])
    key = state['id']
    if not db.execute("""UPDATE review_cards SET level=:level,due_on=:due_on,
        review_count=:review_count,last_reviewed_at=:last_reviewed_at
        WHERE id=:id AND review_count=:review_count+1""",state).rowcount:
        raise ValueError('评分已失效')
    day = db.execute('SELECT reviewed_at FROM review_events WHERE id=?',(record['event'],)).fetchone()[0][:10]
    db.execute('DELETE FROM review_daily_progress WHERE card_id=? AND review_day=?',(key,day))
    if state['daily']:
        db.execute("""INSERT OR REPLACE INTO review_daily_progress VALUES(
            :card_id,:review_day,:initial_level,:needs_relearning,:remembered_streak,
            :had_forgot,:completed,:updated_at)""",state['daily'])
    flag = db.execute("SELECT flagged FROM review_memory WHERE card_id=?",(key,)).fetchone()
    db.execute('DELETE FROM review_memory WHERE card_id=?',(key,))
    if state['memory']:
        db.execute('INSERT INTO review_memory VALUES(:card_id,:stability,:difficulty,:ready,:flagged,:held,:legacy)',state['memory'])
    if flag:
        db.execute("""INSERT INTO review_memory(card_id,flagged) VALUES(?,?)
            ON CONFLICT(card_id) DO UPDATE SET flagged=excluded.flagged""",(key,flag[0]))
    db.execute('DELETE FROM review_events WHERE id=?',(record['event'],))
    db.execute('DELETE FROM review_undo WHERE request=?',(request,))
    db.execute("UPDATE review_mark_requests SET result_json=? WHERE id=?",
               (json.dumps({'undone':True}),request))


def calibrate(db):
    """Fit FSRS decay on delayed reviews. Hold out the most recent fifth."""
    samples=[]
    for stamp,rating,snapshot in db.execute("""SELECT e.reviewed_at,e.rating,u.snapshot
          FROM review_undo u JOIN review_events e ON e.id=u.event ORDER BY e.id DESC LIMIT 20000"""):
        before=json.loads(snapshot)
        old=before['memory']
        if not old or not old['stability'] or not before['last_reviewed_at']:
            continue
        days=(datetime.fromisoformat(stamp)-datetime.fromisoformat(before['last_reviewed_at'])).days
        if days>=1:
            samples.append((days/old['stability'],rating!='forgot'))
    if len(samples)<1000:
        raise ValueError('至少需要 1000 条有记忆状态的跨日评分')
    boundary=len(samples)//5
    valid,train=samples[:boundary],samples[boundary:]
    def loss(decay,rows):
        factor=.9**(-1/decay)-1
        return -sum(math.log(max(1e-12,p if good else 1-p)) for ratio,good in rows
                    for p in [(1+factor*ratio)**-decay])/len(rows)
    old=db.execute('SELECT decay FROM review_policy').fetchone()[0]
    best=min([old]+[v/100 for v in range(10,81,2)],key=lambda v:loss(v,train))
    if loss(best,valid)<loss(old,valid):
        db.execute('UPDATE review_policy SET decay=?',(best,))
    else:
        best=old
    return dict(before=old,after=best,samples=len(samples))


def ensure_loops(db):
    """Optional v6 tables. Never run executescript inside a grading transaction."""
    db.execute("""CREATE TABLE IF NOT EXISTS review_loops(
        id TEXT PRIMARY KEY, day TEXT, scope TEXT, practice TEXT, state TEXT, active INTEGER)""")
    db.execute("""CREATE INDEX IF NOT EXISTS loop_scope ON review_loops(day,scope,practice,active)""")
    db.execute("""CREATE TABLE IF NOT EXISTS review_loop_events(
        request TEXT PRIMARY KEY, session TEXT, card TEXT, rating TEXT, at TEXT,
        kind TEXT, elapsed INTEGER, mastered INTEGER, snapshot TEXT, undone INTEGER DEFAULT 0)""")
    db.execute("CREATE INDEX IF NOT EXISTS loop_history ON review_loop_events(session,card)")


def has_loops(db):
    return db.execute("SELECT 1 FROM sqlite_master WHERE name='review_loops'").fetchone() is not None


def new_loop(day, scope, practice, queue, total):
    return dict(id=uuid.uuid4().hex, day=day, scope=scope, practice=practice,
                queue=queue, total=total, streak={}, entered=0, mastered=0, released=0,
                revision=0, undo='', stopped=False, attempts=0, elapsed=0)


def save_loop(db, state):
    db.execute("""INSERT INTO review_loops VALUES(?,?,?,?,?,?) ON CONFLICT(id)
        DO UPDATE SET state=excluded.state,active=excluded.active""",
        (state['id'],state['day'],state['scope'],state['practice'],json.dumps(state),int(bool(state['queue']))))


def read_loop(db, day, scope, practice, sql, args, identity='', stamp='', graded=None):
    if not has_loops(db):
        return None
    row = db.execute("""SELECT state FROM review_loops WHERE day=? AND scope=? AND practice=?
        AND (id=? OR (?='' AND (active=1 OR practice<>''))) ORDER BY rowid DESC LIMIT 1""",
        (day,scope,practice,identity,identity)).fetchone()
    if not row:
        return None
    return filter_loop(db,json.loads(row[0]),sql,args,stamp,graded)


def filter_loop(db,state,sql,args,stamp,graded=None):
    day,practice = state['day'],state['practice']
    ids = state['queue']
    if ids:
        rows = db.execute("""SELECT c.id,c.due_on,coalesce(m.ready,'') FROM review_cards c
            LEFT JOIN review_memory m ON m.card_id=c.id WHERE c.status='active'
            AND coalesce(m.held,'')<>? AND c.id IN (""" + ','.join('?' for _ in ids) + ')' + sql,[day,*ids,*args])
        active = {key for key,due,ready in rows if practice or key==graded or
                  (due<=day and (key in state['streak'] or ready<=stamp))}
        for key in set(ids)-active:
            state['streak'].pop(key,None)
            state['total'] -= 1
        state['queue'] = [key for key in ids if key in active]
    return state


def loop_step(db, state, raw, stamp, kind):
    key = raw.get('cardId')
    action = raw.get('action','answer')
    rating = raw.get('rating') if action=='answer' else ''
    request = raw.get('requestId')
    if not isinstance(request,str) or not 0<len(request)<=160:
        raise ValueError('无效的重练请求')
    receipt = db.execute('SELECT * FROM review_loop_events WHERE request=?',(request,)).fetchone()
    if receipt:
        if (receipt['session'],receipt['card'],receipt['rating'],receipt['kind'],receipt['undone']) != (
                state['id'],key,rating,kind,0):
            raise ValueError('重复请求与上次不一致')
        return
    if raw.get('revision',0)!=state['revision'] or not state['queue']:
        raise ValueError('练习已更新，请刷新')
    queue, streak = state['queue'], state['streak']
    before = json.dumps(state)
    mastered = 0
    elapsed = min(3600000,max(0,int(raw.get('elapsed',0))))
    if action=='finishLoop':
        state['released'] += len(streak)
        state['queue'] = [k for k in queue if k not in streak]
        state['stopped'] = True
        streak.clear()
    else:
        if key!=queue[0] or (action=='answer' and rating not in RATINGS):
            raise ValueError('练习卡片已变化')
        queue.pop(0)
        if action=='skip':
            queue.append(key)
        elif kind=='repeat':
            if key not in streak:
                raise ValueError('卡片不在重练队列')
            state['attempts'] += 1
            state['elapsed'] += elapsed
            streak[key] = streak[key]+1 if rating in ('remembered','easy') else 0
            if streak[key]>=2:
                del streak[key]
                mastered = 1
                state['mastered'] += 1
            else:
                queue.insert(5 if streak[key] else 3,key)
        elif key in streak:
            raise ValueError('重练不能重复正式评分')
        elif raw.get('legacy'):
            queue.insert(3,key)
        elif rating=='forgot' and raw.get('repeatMissed') is True and not state['stopped']:
            state['entered'] += 1
            streak[key] = 0
            queue.insert(3,key)
    state['revision'] += 1
    if state['undo']:
        db.execute("UPDATE review_loop_events SET snapshot=NULL WHERE request=?",(state['undo'],))
    state['undo'] = request if rating else ''
    db.execute("""INSERT INTO review_loop_events(request,session,card,rating,at,kind,elapsed,mastered,snapshot)
        VALUES(?,?,?,?,?,?,?,?,?)""",(request,state['id'],key,rating,stamp,kind,elapsed,mastered,before if rating else None))
    save_loop(db,state)


def undo_loop(db, state, request):
    row = db.execute("SELECT * FROM review_loop_events WHERE session=? AND request=? AND undone=0",
                     (state['id'],request)).fetchone()
    if not row or not row['snapshot'] or request!=state['undo']:
        raise ValueError('只能撤销最近一次评分')
    if row['kind'] in ('formal','legacy'):
        undo(db,request)
    elif row['kind']=='practice':
        db.execute('DELETE FROM review_practice WHERE session=? AND card_id=?',(state['practice'],row['card']))
    db.execute("UPDATE review_loop_events SET undone=1,snapshot=NULL WHERE request=?",(request,))
    restored = json.loads(row['snapshot'])
    restored.update(undo='',revision=state['revision']+1)
    save_loop(db,restored)
    return restored


def loop_stats(db,since):
    if not has_loops(db):
        return dict(entered=0,mastered=0,attempts=0)
    totals = dict(entered=0,mastered=0,attempts=0)
    for row in db.execute('SELECT state FROM review_loops WHERE day>=?',(since,)):
        state = json.loads(row[0])
        for field in totals:
            totals[field] += state[field]
    return totals


def frequent_misses(db,since):
    if not has_loops(db):
        return set()
    return {row[0] for row in db.execute("""SELECT card FROM review_loop_events
        WHERE at>=? AND undone=0 AND rating='forgot'
        GROUP BY session,card HAVING count(*)>=3""",(since,))}


def practice(db, raw, stamp, settings, scope_sql, args, fetch):
    now = datetime.fromisoformat(stamp)
    day = stamp[:10]
    scope = settings['scopeMode']+':'+settings['scopeDeckId']
    action = raw.get('action')
    if action=='calibrate':
        return calibrate(db)
    if action in ('goals','link'):
        task=str(raw.get('task',''))[:200]
        if action=='link':
            db.execute('DELETE FROM review_goals WHERE task=?',(task,))
            if raw.get('deck'):
                db.execute('INSERT INTO review_goals VALUES(?,?)',(task,raw['deck']))
        return dict(decks=[dict(r) for r in db.execute("""SELECT d.id,d.name,COUNT(c.id) n,
            SUM(CASE WHEN c.due_on<=? THEN 1 ELSE 0 END) due,g.task IS NOT NULL linked
            FROM review_decks d LEFT JOIN review_cards c ON c.deck_id=d.id AND c.status='active'
            LEFT JOIN review_goals g ON g.deck=d.id AND g.task=? GROUP BY d.id ORDER BY d.sort_order""",(day,task))])
    key = str(raw.get('cardId',''))
    sid = str(raw.get('session',''))
    if action == 'undo':
        undo(db,str(raw.get('requestId','')))
        return {}
    if action == 'policy':
        limit, retention = int(raw['limit']), float(raw['retention'])
        if not 0<=limit<=10000 or not .7<=retention<=.99:
            raise ValueError('设置超出范围')
        db.execute('UPDATE review_policy SET new_limit=?,retention=?',(limit,retention))
        return {}
    if action in ('flag','later','early'):
        if not db.execute("SELECT 1 FROM review_cards WHERE id=? AND status='active'",(key,)).fetchone():
            raise ValueError('卡片不可用')
        if action == 'flag':
            db.execute("""INSERT INTO review_memory(card_id,flagged) VALUES(?,1)
                ON CONFLICT(card_id) DO UPDATE SET flagged=1-flagged""",(key,))
        else:
            db.execute('UPDATE review_cards SET due_on=? WHERE id=?',
                       ((now.date()+timedelta(days=int(action=='later'))).isoformat(),key))
            db.execute("""INSERT INTO review_memory(card_id,held) VALUES(?,?)
                ON CONFLICT(card_id) DO UPDATE SET ready='',held=excluded.held""",(key,day if action=='later' else ''))
            if action=='early':
                db.execute("""UPDATE review_daily_progress SET completed=0,needs_relearning=1,
                    remembered_streak=0 WHERE card_id=? AND review_day=?""",(key,day))
        return {}
    if action == 'stats':
        return stats(db, now)
    if action in ('repeat','finishLoop','undoLoop','skipLoop') and not sid:
        loop = read_loop(db,day,scope,'',scope_sql,args,raw.get('loopId',''),stamp)
        if not loop:
            raise ValueError('本组已过期')
        if action=='undoLoop':
            loop=undo_loop(db,loop,raw.get('requestId'))
        else:
            cmd={'repeat':'answer','finishLoop':'finishLoop','skipLoop':'skip'}[action]
            loop_step(db,loop,dict(raw,action=cmd),stamp,'repeat' if cmd=='answer' else cmd)
        return dict(loop=loop,day=day,scope=scope)
    if action not in ('start','resume','answer','skip','finishLoop','undoLoop'):
        raise ValueError('未知操作')
    if action == 'start':
        kind = str(raw.get('kind','mixed'))
        if kind not in ('mixed','custom','weak','early','retry','exam'):
            raise ValueError('无效练习类型')
        size = min(100,max(1,int(raw.get('size',settings['sessionLimit']))))
        since = (now-timedelta(days=30)).isoformat()
        extra,params=[],[]
        if raw.get('ids'):
            ids=raw['ids']
            if not isinstance(ids,list) or len(ids)>500 or not all(isinstance(i,str) for i in ids):
                raise ValueError('每次最多选择 500 张卡片')
            extra.append('c.id IN ('+','.join('?' for _ in ids)+')')
            params.extend(ids)
        if raw.get('since'):
            extra.append('c.created_at>=?')
            params.append(datetime.fromisoformat(raw['since']).date().isoformat())
        if raw.get('maturity'):
            extra.append('c.level BETWEEN ? AND ?')
            params.extend({'生':(0,0),'疑':(1,2),'熟':(3,5)}[raw['maturity']])
        if raw.get('mistakes'):
            extra.append("""c.id IN (SELECT card_id FROM review_events WHERE reviewed_at>=? AND rating='forgot'
                           UNION SELECT card_id FROM review_practice WHERE at>=? AND rating='forgot')""")
            params.extend([(now-timedelta(days=7)).isoformat()]*2)
        rows = db.execute("""WITH firsts AS (
          SELECT card_id,rating,MIN(id) FROM review_events WHERE reviewed_at>=?
          GROUP BY card_id,substr(reviewed_at,1,10)),
          history AS (SELECT card_id,AVG(rating='forgot') failure,
          SUM(rating IN ('forgot','vague')) errors FROM firsts GROUP BY card_id),
          recent AS (SELECT card_id,MAX(s.rowid) recent,SUM(rating IN ('forgot','vague')) mistakes
          FROM review_practice p JOIN review_sessions s ON p.session=s.id WHERE at>=? GROUP BY card_id)
          SELECT c.id,c.level,c.review_count,c.last_reviewed_at,c.due_on,m.stability,m.difficulty,
          coalesce(m.flagged,0) flagged,v.note family,coalesce(h.errors,0)+coalesce(p.mistakes,0) errors,
          coalesce(h.failure,0) failure,coalesce((SELECT rating='forgot' FROM review_events
          WHERE card_id=c.id ORDER BY id DESC LIMIT 1),0) last_failed,p.recent
          FROM review_cards c LEFT JOIN review_memory m ON c.id=m.card_id
          LEFT JOIN review_variants v ON c.id=v.card_id LEFT JOIN history h ON c.id=h.card_id
          LEFT JOIN recent p ON c.id=p.card_id WHERE c.status='active' """+scope_sql+
          ("" if kind in ('custom','exam','early','retry','weak') else " AND c.review_count>0")+
          " AND COALESCE(m.held,'')<>?"+
          (""" AND EXISTS(SELECT 1 FROM review_practice WHERE session=? AND card_id=c.id
             AND rating IN ('forgot','vague'))""" if kind=='retry' else '')+
          (""" AND c.id IN (SELECT card_id FROM review_card_tags t JOIN review_tags g
              ON t.tag_id=g.id WHERE g.name=?)""" if raw.get('tag') else '')+
          (" AND c.card_type=?" if raw.get('type') else '')+''.join(' AND '+condition for condition in extra),
          [since,since,*args,day]+([sid] if kind=='retry' else [])+
          ([str(raw['tag'])] if raw.get('tag') else [])+([str(raw['type'])] if raw.get('type') else [])+params).fetchall()
        if kind=='weak':
            frequent = frequent_misses(db,since)
            candidates = [dict(r,errors=r['errors']+3) if r['id'] in frequent else r
                          for r in rows if r['id'] in frequent or r['flagged'] or (r['review_count'] and r['errors'])]
            rows = candidates or [r for r in rows if r['review_count']]
        if kind=='early':
            rows = [r for r in rows if not r['review_count']]
        if not rows:
            raise ValueError('当前范围没有符合条件的卡片')
        last = db.execute('SELECT card_id FROM review_practice ORDER BY rowid DESC LIMIT 1').fetchone()
        ids = select_group(rows,now,size,last[0] if last else '')
        sid = uuid.uuid4().hex
        if kind=='exam':
            kind='exam:'+str(max(1,min(300,int(raw.get('minutes',30)))))
        db.execute('INSERT INTO review_sessions VALUES(?,?,?,?,?,?)',(sid,scope,day,kind,json.dumps(ids),stamp))
    session = db.execute('SELECT * FROM review_sessions WHERE id=? AND scope=? AND day=?',(sid,scope,day)).fetchone()
    if not session:
        raise ValueError('练习会话已过期，请重新开始')
    ids = json.loads(session['queue'])
    exam = session['kind'].startswith('exam:')
    deadline = (datetime.fromisoformat(session['started'])+
                timedelta(minutes=int(session['kind'].split(':')[1]))) if exam else None
    expired = deadline is not None and now>=deadline
    loop = None if exam else read_loop(db,day,scope,sid,scope_sql,args,raw.get('loopId',''))
    if raw.get('loopId') and not loop:
        raise ValueError('练习已更新，请刷新')
    if not exam and not loop and action=='answer' and raw.get('repeatMissed') is True:
        ensure_loops(db)
        seen = {r[0] for r in db.execute('SELECT card_id FROM review_practice WHERE session=?',(sid,))}
        remaining = [k for k in ids if k not in seen]
        loop = filter_loop(db,new_loop(day,scope,sid,remaining,len(ids)),scope_sql,args,stamp)
    if loop and action=='undoLoop':
        loop = filter_loop(db,undo_loop(db,loop,raw.get('requestId')),scope_sql,args,stamp)
    elif loop and action in ('answer','skip','finishLoop'):
        kind = 'repeat' if key in loop['streak'] else 'practice'
        previous = db.execute("SELECT kind FROM review_loop_events WHERE request=?",(raw.get('requestId'),)).fetchone()
        if previous:
            kind = previous[0]
        loop_step(db,loop,dict(raw,legacy=False),stamp,kind if action=='answer' else action)
        if action=='answer' and kind=='practice':
            db.execute("INSERT OR IGNORE INTO review_practice VALUES(?,?,?,?,?)",
                (sid,key,raw['rating'],stamp,min(3600000,max(0,int(raw.get('elapsed',0))))))
    elif action == 'answer' and not expired:
        rating = raw.get('rating')
        if key not in ids or rating not in RATINGS:
            raise ValueError('练习评分无效')
        db.execute("""INSERT OR IGNORE INTO review_practice SELECT ?,id,?,?,? FROM review_cards c
           WHERE c.id=? AND c.status='active'"""+scope_sql,
           [sid,rating,stamp,min(3600000,max(0,int(raw.get('elapsed',0)))),key,*args])
    elif action=='skip' and key in ids:
        ids.remove(key)
        ids.append(key)
        db.execute('UPDATE review_sessions SET queue=? WHERE id=?',(json.dumps(ids),sid))
    done = dict(db.execute('SELECT card_id,rating FROM review_practice WHERE session=?',(sid,)))
    if not loop and action=='answer' and key in done and done[key]!=raw.get('rating'):
        raise ValueError('该题已评分，请刷新练习')
    remaining = loop['queue'] if loop else [k for k in ids if k not in done]
    cards = fetch(remaining,scope_sql,args) if remaining and not expired else []
    return dict(session=sid, loop=loop, kind=session['kind'], day=day, cards=cards, done=list(done.values()), total=len(ids),
                started=session['started'], scope=scope, deadline=deadline.isoformat() if deadline else '',expired=expired,
                elapsed=(loop['elapsed'] if loop else 0) +
                        (db.execute('SELECT SUM(elapsed) FROM review_practice WHERE session=?',(sid,)).fetchone()[0] or 0))


def stats(db, now):
    since = (now-timedelta(days=30)).date().isoformat()
    def rows(sql, args=()):
        return [dict(r) for r in db.execute(sql,args)]
    retention=[recall(s,max(0,(now-datetime.fromisoformat(stamp)).days)) for s,stamp in db.execute(
        """SELECT m.stability,c.last_reviewed_at FROM review_memory m JOIN review_cards c ON c.id=m.card_id
           WHERE c.status='active' AND m.stability>0 AND c.last_reviewed_at!=''""")]
    return dict(
        loop=loop_stats(db,since),
        frequent=sorted(frequent_misses(db,since)),
        recall=sum(retention)/len(retention) if retention else None,
        duration=db.execute("""SELECT avg(elapsed) FROM review_undo u JOIN review_events e ON e.id=u.event
            WHERE e.reviewed_at>=? AND elapsed>0""",(since,)).fetchone()[0],
        levels=rows("SELECT level,count(*) n FROM review_cards WHERE status='active' GROUP BY level"),
        policy=dict(db.execute('SELECT * FROM review_policy').fetchone()),
        days=rows("""SELECT day,count(*) n,sum(rating!='forgot') ok FROM (
          SELECT substr(reviewed_at,1,10) day,card_id,rating,min(id) FROM review_events
          WHERE reviewed_at>=? GROUP BY day,card_id) GROUP BY day ORDER BY day""",(since,)),
        forecast=rows("""SELECT due_on day,count(*) n FROM review_cards WHERE status='active'
          AND due_on BETWEEN ? AND ? GROUP BY day ORDER BY day""",
          (now.date().isoformat(),(now.date()+timedelta(days=30)).isoformat())),
        ratings=rows('SELECT rating,count(*) n FROM review_events WHERE reviewed_at>=? GROUP BY rating',(since,)),
        decks=rows("""SELECT coalesce(d.name,'未分类') name,count(*) n,avg(e.rating!='forgot') rate
          FROM review_events e JOIN review_cards c ON c.id=e.card_id LEFT JOIN review_decks d ON c.deck_id=d.id
          WHERE e.reviewed_at>=? GROUP BY c.deck_id""",(since,)),
        practice=rows('SELECT rating,count(*) n,avg(elapsed) ms FROM review_practice WHERE at>=? GROUP BY rating',(since,)),
        weak=rows("""WITH errors AS (SELECT card_id FROM review_events WHERE reviewed_at>=?
          AND rating IN ('forgot','vague') UNION ALL SELECT card_id FROM review_practice WHERE at>=?
          AND rating IN ('forgot','vague')) SELECT c.id,substr(c.prompt,1,100) prompt,count(e.card_id) n,m.flagged
          FROM review_cards c LEFT JOIN errors e ON c.id=e.card_id LEFT JOIN review_memory m ON m.card_id=c.id
          WHERE c.status='active' AND (m.flagged OR e.card_id IS NOT NULL)
          GROUP BY c.id ORDER BY m.flagged DESC,n DESC LIMIT 100""",(since,since)))
