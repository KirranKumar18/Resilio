import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch

class MonitorLabTests(unittest.TestCase):
    def setUp(self):
        self.sent=[]
        def invoke(**kw):
            self.sent.append(json.loads(kw['Payload']));return {'Payload':io.BytesIO(b'{"status":"off","nodes":[]}')}
        fake=types.SimpleNamespace(client=lambda *a,**k:types.SimpleNamespace(invoke=invoke))
        with patch.dict(sys.modules,{'boto3':fake}):
            spec=importlib.util.spec_from_file_location('monitor_under_test',Path(__file__).with_name('monitor-api.py'));self.m=importlib.util.module_from_spec(spec);spec.loader.exec_module(self.m)
        self.env=patch.dict(os.environ,{'DASHBOARD_TOKEN':'test-token-which-is-long-enough','LAB_FUNCTION':'lab-test','ALLOWED_ORIGINS':'https://example.test'});self.env.start()
    def tearDown(self):self.env.stop()
    def event(self,body=None,authorized=True,method='POST'):
        return {'rawPath':'/api/lab','requestContext':{'http':{'method':method}},'headers':{'origin':'https://example.test','content-type':'application/json',**({'authorization':'Bearer test-token-which-is-long-enough'} if authorized else {})},'body':json.dumps(body or {})}
    def test_unauthenticated_cannot_control_servers(self):
        self.assertEqual(self.m.handler(self.event({'action':'start'},False),None)['statusCode'],401);self.assertFalse(self.sent)
    def test_audit_requires_auth_and_limits_inputs(self):
        event={**self.event(method='GET',authorized=False),'rawPath':'/api/cloudtrail'}
        self.assertEqual(self.m.handler(event,None)['statusCode'],401)
        event['headers']=self.event()['headers']
        event['queryStringParameters']={'region':'other'}
        self.assertEqual(self.m.handler(event,None)['statusCode'],400)
        event['queryStringParameters']={}
        with patch.dict(sys.modules,{'audit_history':types.SimpleNamespace(history=lambda day:{'events':[]})}):
            self.assertEqual(self.m.handler(event,None)['statusCode'],200)
        event['requestContext']['http']['method']='POST'
        self.assertEqual(self.m.handler(event,None)['statusCode'],404)
    def test_experiment_envelope(self):
        payload={'action':'trace','zone':'ap-south-1a','mode':'live','fault':True}
        self.assertEqual(self.m.handler(self.event(payload,False),None)['statusCode'],401)
        for bad in [{'mode':'other'},{'zone':'other'},{'fault':1}]:
            self.assertEqual(self.m.handler(self.event({**payload,**bad}),None)['statusCode'],400)
        self.assertFalse(self.sent)
        self.assertEqual(self.m.handler(self.event({**payload,'host':'foreign','traceId':'fake'}),None)['statusCode'],502)
        sent=self.sent[-1]
        self.assertEqual(len(sent.pop('traceId')),32)
        self.assertEqual(sent,payload)
    def test_drill_whitelist_authentication_and_input_filter(self):
        payload={'action':'drill','scenario':'crash','zone':'ap-south-1a'}
        self.assertEqual(self.m.handler(self.event(payload,False),None)['statusCode'],401)
        for bad in [{'scenario':'terminate'},{'zone':'other'}]:
            self.assertEqual(self.m.handler(self.event({**payload,**bad}),None)['statusCode'],400)
        catalog=json.loads((Path(__file__).parents[1]/'src/monitoring/scenarios.json').read_text())
        for item in catalog:
            payload['scenario']=item['id']
            self.assertEqual(self.m.handler(self.event({**payload,'host':'override'}),None)['statusCode'],200)
            self.assertEqual(self.sent[-1],payload)
    def test_api_failure_does_not_confirm_a_database_crash(self):
        with patch.object(self.m.urllib.request,'urlopen',side_effect=TimeoutError()):
            self.assertEqual(self.m.health()[0]['database'],'unconfirmed')
    def test_watchdog_and_unknown_actions_not_exposed_to_browser(self):
        for action in ['tick','terminate','extend','anything']:
            self.assertEqual(self.m.handler(self.event({'action':action}),None)['statusCode'],400)
        self.assertFalse(self.sent)
    def test_get_only_reads_status_and_cors_permits_json_posts(self):
        r=self.m.handler(self.event({'action':'start'},method='GET'),None)
        self.assertEqual(self.sent,[{'action':'status'}]);self.assertEqual(r['statusCode'],200);self.assertIn('POST',r['headers']['access-control-allow-methods'])
    def test_only_action_and_instance_id_are_forwarded(self):
        self.m.handler(self.event({'action':'fault','instanceId':'i-a','region':'other','commands':['bad']}),None)
        self.assertEqual(self.sent,[{'action':'fault','instanceId':'i-a'}])
    def test_unconfigured_lab_is_not_faked(self):
        with patch.dict(os.environ,{'LAB_FUNCTION':''}):self.assertEqual(self.m.handler(self.event(),None)['statusCode'],503)
    def test_traffic_is_authenticated_and_bounded(self):
        payload={'action':'traffic','zone':'ap-south-1b','count':10,'extra':'ignored'}
        self.assertEqual(self.m.handler(self.event(payload,False),None)['statusCode'],401)
        for invalid in [{'zone':'us-east-1a'},{'count':21},{'count':True}]:
            self.assertEqual(self.m.handler(self.event({**payload,**invalid}),None)['statusCode'],400)
        self.assertFalse(self.sent)
        self.assertEqual(self.m.handler(self.event(payload),None)['statusCode'],200)
        self.assertEqual(self.sent,[{'action':'traffic','zone':'ap-south-1b','count':10}])
        for cap in [{'rate':21},{'concurrency':False},{'concurrency':0},{'concurrency':5}]:
            self.assertEqual(self.m.handler(self.event({**payload,**cap}),None)['statusCode'],400)
    def test_live_traffic_is_authenticated_and_aggregates_actual_log_counts(self):
        event=self.event(method='GET'); event['rawPath']='/api/traffic'
        messages=[{'ZoneARequests':2,'ZoneBRequests':5,'ReroutedRequests':3,'UnavailableRequests':1},
                  {'ZoneARequests':3,'ZoneBRequests':1,'ReroutedRequests':0,'UnavailableRequests':0}]
        logs=types.SimpleNamespace(filter_log_events=lambda **kw:{'events':[{'message':json.dumps(m)} for m in messages]})
        with patch.object(self.m.boto3,'client',return_value=logs):
            response=self.m.handler(event,None);self.assertEqual(response['statusCode'],200)
            self.assertEqual(json.loads(response['body'])['counts'],{'zoneA':5,'zoneB':6,'rerouted':3,'failed':1})
            del event['headers']['authorization'];self.assertEqual(self.m.handler(event,None)['statusCode'],401)
    def test_recovery_endpoint_allows_only_named_actions_and_no_target_override(self):
        event=self.event({'action':'db-pitr','database':'foreign'});event['rawPath']='/api/database-recovery'
        self.assertEqual(self.m.handler(event,None)['statusCode'],200)
        self.assertEqual(self.sent,[{'action':'db-pitr'}])
        event['body']=json.dumps({'action':'delete'});self.assertEqual(self.m.handler(event,None)['statusCode'],400)
        del event['headers']['authorization'];self.assertEqual(self.m.handler(event,None)['statusCode'],401)

if __name__=='__main__':unittest.main()
