import os
import random
import tempfile
import unittest
import uuid
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

os.environ.setdefault('RELATUM_DATA_ROOT', tempfile.mkdtemp())
import app
import review_engine as engine


class EngineTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.day = '2026-12-15'
        self.time = '09:00:00'
        self.root = Path(temp.name)
        for p in [patch.object(app,'DATA',self.root),
                  patch.object(app,'REVIEW_DB_FILE',self.root/'review.db'),
                  patch.object(app,'_study_now',side_effect=lambda:self.day+'T'+self.time)]:
            p.start()
            self.addCleanup(p.stop)

    def new(self, **kw):
        return app.create_review_card(dict({'prompt':'A','answer':'B'},**kw))['id']

    def mark(self,key,rating='remembered'):
        return app.review_mark_payload(dict(cardId=key,rating=rating,scheduler='fsrs6'))

    def practice(self,action='start',**kw):
        return app.review_practice_payload(dict(action=action,**kw))

    def test_intervals_and_undo(self):
        key=self.new()
        self.assertEqual(app.review_pool_payload()['cards'][0]['intervals'],[0,1,2,8])
        self.mark(key,'forgot')
        self.assertFalse(app.review_pool_payload()['cards'])
        self.time='09:10:00'
        self.assertEqual(app.review_pool_payload()['cards'][0]['id'],key)
        result=self.mark(key)
        self.assertEqual(result['completedToday'],1)
        self.practice('undo',requestId=result['requestId'])
        self.assertEqual(app.review_pool_payload()['cards'][0]['reviewCount'],1)
        self.assertEqual(app.review_pool_payload()['completedToday'],0)

    def test_small_and_mature(self):
        keys=[self.new() for _ in range(3)]
        for key in keys:self.mark(key,'easy')
        before=app.review_cards_payload()
        previous=''
        for _ in range(5):
            group=self.practice()
            self.assertNotEqual(group['cards'][0]['id'],previous)
            self.assertEqual({c['id'] for c in group['cards']},set(keys))
            while group['cards']:
                previous=group['cards'][0]['id']
                payload=dict(session=group['session'],cardId=previous,rating='easy')
                group=self.practice('answer',**payload)
                self.assertEqual(group,self.practice('answer',**payload))
        self.assertEqual(before,app.review_cards_payload())
        self.assertEqual(app.review_pool_payload()['extraToday'],15)

    def test_single_and_scope(self):
        a=self.new()
        self.mark(a)
        self.new(status='archived')
        self.new(status='suspended')
        self.new()
        one=self.practice()
        self.assertEqual(one['total'],1)
        self.assertEqual(self.practice('resume',session=one['session']),one)
        self.assertEqual(self.practice()['cards'][0]['id'],a)
        self.day='2026-12-16'
        with self.assertRaises(ValueError):self.practice('resume',session=one['session'])

    def test_variants(self):
        self.new(type='reverse')
        self.new(type='cloze',prompt='{{c1::one}} {{c2::two}}')
        cards=app.review_cards_payload()['cards']
        self.assertEqual(len(cards),4)
        self.assertEqual(len({c['family'] for c in cards}),2)
        self.assertTrue(any(c['prompt']=='B' and c['answer']=='A' for c in cards))
        with self.assertRaises(ValueError):self.new(type='single')
        self.assertEqual(len(app.review_cards_payload()['cards']),4)

    def test_exam_and_limits(self):
        self.practice('policy',limit=1,retention=.9)
        self.new()
        self.new()
        self.assertEqual(len(app.review_pool_payload()['cards']),1)
        exam=self.practice(kind='exam',minutes=2)
        self.time='09:03:00'
        self.assertTrue(self.practice('resume',session=exam['session'])['expired'])

    def test_edit_variants(self):
        key=self.new()
        self.mark(key)
        app.update_review_card(dict(id=key,prompt='Q',answer='A',type='reverse'))
        cards=app.review_cards_payload()['cards']
        self.assertEqual(len(cards),2)
        other=next(c for c in cards if c['id']!=key)
        update=dict(id=key,prompt='Q',answer='A',type='basic')
        with self.assertRaises(engine.VariantConfirmation):app.update_review_card(update)
        self.assertEqual(app.review_cards_payload()['count'],2)
        app.update_review_card({**update,'confirmVariants':[other['id']]})
        self.assertEqual(app.review_cards_payload()['cards'][0]['reviewCount'],1)

    def test_seeded_recommendation(self):
        now=datetime(2026,12,15)
        rows=[dict(id=str(i),last_reviewed_at='2026-12-12',difficulty=5,stability=30,
                   due_on='2027-01-01',recent=0,family='',errors=0,flagged=0,failure=0,last_failed=0)
              for i in range(50)]
        rows[0].update(difficulty=10,stability=.1,errors=3,failure=1,last_failed=1)
        results=[engine.select_group(rows,now,10,rng=random.Random(i)) for i in range(50)]
        self.assertGreater(sum('0' in group for group in results),40)
        self.assertTrue(all(len(set(group))==10 for group in results))

    def test_migration_backup(self):
        a=self.new()
        db=app._review_connect()
        db.execute('PRAGMA user_version=5')
        db.close()
        self.assertEqual(app.review_pool_payload()['cards'][0]['id'],a)
        self.assertEqual(len(list(self.root.glob('review-v5-*.backup'))),1)

    def test_large_library_and_filters(self):
        payload=dict(batchId='browser-import-mixed-001',duplicateMode='skip',
                     rows=[dict(prompt='词汇'+str(i),answer='meaning',type='reverse',tags=['双向']) for i in range(510)])
        app.import_review_cards(payload)
        manifest=app.review_cards_payload(True)
        self.assertTrue(manifest['compact'])
        self.assertEqual(len(manifest['cards']),1020)
        self.assertEqual(len(self.practice('search',query='词汇500')['ids']),2)
        ids=[c['id'] for c in manifest['cards'][:400]]
        self.assertEqual(len(self.practice('details',ids=ids,summary=True)['cards']),400)
        group=self.practice(kind='custom',tag='双向',size=50)
        self.assertEqual(group['total'],50)
        self.assertEqual(len(group['cards']),3)
        self.assertEqual(app.preview_review_import(payload)['counts']['duplicate'],510)

    def test_undo_receipt_and_policy(self):
        a=self.new()
        request=dict(cardId=a,requestId='once',scheduler='fsrs6',rating='easy',expectedReviewCount=0)
        app.review_mark_payload(request)
        self.practice('undo',requestId='once')
        with self.assertRaises(app.ReviewMarkConflict):app.review_mark_payload(request)
        with self.assertRaises(ValueError):self.practice('calibrate')
        self.assertEqual(app.review_pool_payload()['cards'][0]['reviewCount'],0)

    def test_legacy_pending(self):
        a=self.new()
        app.mark_review_card(a,'forgot')
        db=app._review_connect()
        db.execute('PRAGMA user_version=5')
        db.close()
        self.assertTrue(app.review_pool_payload()['cards'][0]['legacy'])
        self.assertFalse(self.mark(a)['card']['dailyReview']['completed'])
        self.assertTrue(self.mark(a)['card']['dailyReview']['completed'])
        self.assertFalse(app.review_pool_payload()['cards'])
