import datetime
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch

def load(name, filename, client):
    with patch.dict(sys.modules, {'boto3': types.SimpleNamespace(client=client)}):
        spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(filename))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    return module

def group(service, kind, value, unit='USD'):
    return {'Keys':[service,kind], 'Metrics':{'UnblendedCost':{'Amount':value,'Unit':unit}}}

def period(groups, day='2026-12-20'):
    return {'TimePeriod':{'Start':day,'End':'2026-12-21'},'Groups':groups,'Estimated':True}

class BillingTests(unittest.TestCase):
    def setUp(self):
        self.m=load('billing_test','billing-collector.py',lambda *a,**k:None)
    def summary(self,pages):
        return self.m.summarize(pages,'509466247363','2026-12-01','2026-12-22','2026-12-21T14:00:00+00:00')
    def test_exact_money_credits_refunds_and_paginated_days(self):
        report=self.summary([{'ResultsByTime':[period([group('RDS','Usage','0.1'),group('RDS','Credit','-0.07')])]},
                             {'ResultsByTime':[period([group('EC2','Usage','0.2'),group('EC2','Refund','-0.03')])]}])
        self.assertEqual(report['totals'],{'charges':'0.3','creditsAndRefunds':'-0.10','net':'0.20'})
        self.assertEqual(report['daily'][19]['net'],'0.20')
        self.assertIsNone(report['daily'][0]['net'])
        self.assertFalse(report['daily'][0]['reported'])
    def test_no_data_is_not_zero_and_reported_free_usage_is_zero(self):
        self.assertIsNone(self.summary([{'ResultsByTime':[period([])]}])['totals'])
        zero=self.summary([{'ResultsByTime':[period([group('Lambda','Usage','0')])]}])
        self.assertEqual(zero['status'],'available');self.assertEqual(zero['totals']['net'],'0')
    def test_mixed_currencies_duplicate_groups_and_nonfinite_amounts_fail(self):
        for groups in [[group('A','Usage','1'),group('B','Usage','1','EUR')],
                       [group('A','Usage','1'),group('A','Usage','2')], [group('A','Usage','NaN')]]:
            with self.assertRaises(ValueError):self.summary([{'ResultsByTime':[period(groups)]}])
    def test_handler_filters_account_paginates_and_deduplicates(self):
        class Missing(Exception):pass
        calls=[];saved=[];objects={}
        def get(**kw):
            key=kw['Key']
            if key not in objects:raise Missing()
            return {'Body':io.BytesIO(objects[key]),'ETag':'etag'}
        def put(**kw):
            saved.append(kw);objects[kw['Key']]=kw['Body']
        storage=types.SimpleNamespace(exceptions=types.SimpleNamespace(NoSuchKey=Missing),
            get_object=get,put_object=put)
        def query(**kw):
            calls.append(kw.copy());day=datetime.datetime.now(datetime.timezone.utc).date().isoformat()
            return {'ResultsByTime':[period([group('A' if len(calls)==1 else 'B','Usage','1')],day)],
                    **({'NextPageToken':'page-2'} if len(calls)==1 else {})}
        clients={'s3':storage,'ce':types.SimpleNamespace(get_cost_and_usage=query),
                 'freetier':types.SimpleNamespace(get_account_plan_state=lambda:{'accountId':'509466247363'})}
        self.m.boto3=types.SimpleNamespace(client=lambda name,**kw:clients[name])
        with patch.dict(os.environ,{'ACCOUNT_ID':'509466247363','BILLING_BUCKET':'private'}):
            self.m.handler({},None);self.assertEqual(self.m.handler({},None)['status'],'already-checked-today')
        self.assertEqual(len(calls),2);self.assertEqual(calls[1]['NextPageToken'],'page-2')
        self.assertEqual(calls[0]['Filter']['Dimensions']['Values'],['509466247363'])
        self.assertEqual(saved[0]['Key'],'monitoring/billing-lock.json')
        self.assertEqual(saved[0]['IfNoneMatch'],'*')
        self.assertEqual(saved[1]['Key'],'monitoring/billing.json')
        self.assertEqual(saved[0]['ServerSideEncryption'],'AES256')
    def test_failed_query_preserves_last_good_amounts_and_timestamp(self):
        class Missing(Exception):pass
        previous={'accountId':'509466247363','status':'available','totals':{'net':'12.34'},'collectedAt':'2026-11-30T00:00:00+00:00','lastAttemptAt':'2026-11-30T00:00:00+00:00'}
        saved=[]
        def get(**kw):
            if kw['Key'].endswith('billing-lock.json'):raise Missing()
            return {'Body':io.BytesIO(json.dumps(previous).encode())}
        storage=types.SimpleNamespace(exceptions=types.SimpleNamespace(NoSuchKey=Missing),get_object=get,put_object=lambda **kw:saved.append(json.loads(kw['Body'])) if kw['Key'].endswith('billing.json') else None)
        def fail(**kw):raise PermissionError('Do not expose this detail')
        self.m.boto3=types.SimpleNamespace(client=lambda name,**kw:storage if name=='s3' else types.SimpleNamespace(get_account_plan_state=fail,get_cost_and_usage=fail))
        with patch.dict(os.environ,{'ACCOUNT_ID':'509466247363','BILLING_BUCKET':'private'}):self.m.handler({},None)
        self.assertEqual(saved[0]['totals']['net'],'12.34');self.assertEqual(saved[0]['collectedAt'],previous['collectedAt'])
        self.assertEqual(saved[0]['collection']['status'],'error');self.assertNotIn('Do not expose',json.dumps(saved[0]))
    def test_lock_prevents_concurrent_paid_queries_and_uses_conditional_takeover(self):
        now=datetime.datetime.now(datetime.timezone.utc);puts=[]
        storage=types.SimpleNamespace(get_object=lambda **kw:{'Body':io.BytesIO(json.dumps({'expiresAt':int(now.timestamp())+60}).encode()),'ETag':'prior'},put_object=lambda **kw:puts.append(kw))
        self.assertFalse(self.m.acquire_lock(storage,'private',now));self.assertEqual(puts,[])
        later=now+datetime.timedelta(seconds=120)
        self.assertTrue(self.m.acquire_lock(storage,'private',later));self.assertEqual(puts[0]['IfMatch'],'prior')

class BillingEndpointTests(unittest.TestCase):
    def setUp(self):
        self.reads=[]
        class Missing(Exception):pass
        self.Missing=Missing
        self.report={'status':'available','collectedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),
                     'period':{'start':datetime.datetime.now(datetime.timezone.utc).date().replace(day=1).isoformat()},'collection':{'status':'ok'},'totals':{'net':'1.25'}}
        def get(**kw):self.reads.append(kw);return {'Body':io.BytesIO(json.dumps(self.report).encode())}
        self.storage=types.SimpleNamespace(get_object=get,exceptions=types.SimpleNamespace(NoSuchKey=Missing))
        self.m=load('billing_monitor_test','monitor-api.py',lambda *a,**kw:self.storage)
        self.env=patch.dict(os.environ,{'DASHBOARD_TOKEN':'secret','SNAPSHOT_BUCKET':'private','ALLOWED_ORIGINS':'https://test'});self.env.start()
    def tearDown(self):self.env.stop()
    def event(self,token='secret',method='GET'):
        return {'rawPath':'/api/billing','headers':{'authorization':'Bearer '+token,'origin':'https://test'},'requestContext':{'http':{'method':method}}}
    def test_password_required_and_only_fixed_snapshot_read(self):
        self.assertEqual(self.m.handler(self.event('wrong'),None)['statusCode'],401);self.assertEqual(self.reads,[])
        response=self.m.handler(self.event(),None);self.assertEqual(response['statusCode'],200)
        self.assertEqual(self.reads,[{'Bucket':'private','Key':'monitoring/billing.json'}])
        self.assertEqual(response['headers']['access-control-allow-origin'],'https://test')
    def test_stale_and_prior_month_reports_are_marked(self):
        self.report['collectedAt']='2026-01-01T00:00:00+00:00'
        self.assertTrue(json.loads(self.m.handler(self.event(),None)['body'])['stale'])
        self.report['collectedAt']=datetime.datetime.now(datetime.timezone.utc).isoformat()
        self.report['period']['start']='2020-01-01'
        self.assertTrue(json.loads(self.m.handler(self.event(),None)['body'])['stale'])
    def test_unavailable_snapshot_is_503_without_fabricated_amounts(self):
        def missing(**kw):raise self.Missing()
        self.storage.get_object=missing
        response=self.m.handler(self.event(),None)
        self.assertEqual(response['statusCode'],503);self.assertNotIn('totals',json.loads(response['body']))
    def test_browser_cannot_trigger_a_paid_collection(self):
        self.assertEqual(self.m.handler(self.event(method='POST'),None)['statusCode'],404);self.assertEqual(self.reads,[])

if __name__=='__main__':unittest.main()
