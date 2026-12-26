import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch

class Table:
    def __init__(self): self.item = {}; self.lease = {}
    def get_item(self, **kw): return {'Item':dict(self.item if kw['Key']['pk']=='session' else self.lease)}
    def put_item(self, **kw):
        if kw['Item']['pk']=='traffic-lease':
            values=kw.get('ExpressionAttributeValues',{})
            if ':now' in values and self.lease.get('expiresAt',0)>values[':now']: raise RuntimeError('lease held')
            if ':token' in values and self.lease.get('token')!=values[':token']: raise RuntimeError('lease changed')
            self.lease=dict(kw['Item']); return
        previous = self.item
        if previous and kw.get('ExpressionAttributeValues',{}).get(':v') != previous['version']: raise RuntimeError('conflict')
        if not previous and kw.get('ConditionExpression')!='attribute_not_exists(pk)': raise RuntimeError('unsafe write')
        self.item = dict(kw['Item'])

class EC2:
    def __init__(self):
        self.fleet = [{'InstanceId':'i-a','State':{'Name':'running'},'Placement':{'AvailabilityZone':'ap-south-1a'}}, {'InstanceId':'i-b','State':{'Name':'running'},'Placement':{'AvailabilityZone':'ap-south-1b'}}]
        self.stopped=[];self.started=[]
    def describe_instances(self,**kw):
        assert {'Name':'tag:resilio:lab','Values':['resilio-phase1']} in kw['Filters']
        return {'Reservations':[{'Instances':self.fleet}]}
    def stop_instances(self,InstanceIds): self.stopped.extend(InstanceIds)
    def start_instances(self,InstanceIds): self.started.extend(InstanceIds)

class DB:
    def __init__(self):self.state='available';self.stops=0;self.starts=0
    def describe_db_instances(self,**kw):return {'DBInstances':[{'DBInstanceStatus':self.state}]}
    def stop_db_instance(self,**kw):self.stops+=1
    def start_db_instance(self,**kw):self.starts+=1

class Probe:
    def invoke(self,**kw):return {'Payload':io.BytesIO(json.dumps({'nodes':[{'zone':'ap-south-1a','healthy':True},{'zone':'ap-south-1b','healthy':True}]}).encode())}

class ShutdownTests(unittest.TestCase):
    def setUp(self):
        self.table=Table();self.ec2=EC2();self.db=DB();self.probe=Probe()
        fake=types.SimpleNamespace(client=lambda s,**kw:{'ec2':self.ec2,'rds':self.db,'lambda':self.probe}[s],resource=lambda *a,**kw:types.SimpleNamespace(Table=lambda n:self.table))
        with patch.dict(sys.modules,{'boto3':fake}),patch.dict(os.environ,{'SESSION_TABLE':'test','DATABASE_ID':'db-test','ROUTER_FUNCTION':'router'}):
            spec=importlib.util.spec_from_file_location('lab',Path(__file__).with_name('lab-controller.py'));self.lab=importlib.util.module_from_spec(spec);spec.loader.exec_module(self.lab)
        self.env=patch.dict(os.environ,{'DATABASE_ID':'db-test','ROUTER_FUNCTION':'router'});self.env.start()
        self.clock=patch.object(self.lab.time,'time',return_value=1000);self.clock.start()
    def tearDown(self):self.env.stop();self.clock.stop()
    def active(self,**extra):self.table.item={'pk':'session','version':1,'status':'running','startedAt':0,'deadline':15400,'fault':None,**extra}
    def test_traffic_requires_running_session_and_redirects_away_from_stopped_zone(self):
        action={'action':'traffic','zone':'ap-south-1b','count':10}
        with self.assertRaises(ValueError): self.lab.handler(action,None)
        self.active(fault={'instanceId':'i-b','restoreAt':1120})
        self.ec2.fleet[1]['State']['Name']='stopped'
        with patch.object(self.probe,'invoke',return_value={'Payload':io.BytesIO(b'{"zone":"ap-south-1b","attempted":10}')}) as invoke:
            self.assertEqual(self.lab.handler(action,None)['attempted'],10)
            self.assertEqual(json.loads(invoke.call_args.kwargs['Payload']),{'__labTraffic':True,'zone':'ap-south-1b','count':10,'unavailableZones':['ap-south-1b']})
            self.assertEqual(self.table.lease['expiresAt'],1000)
            self.assertEqual(self.table.item['fault']['instanceId'],'i-b')
    def test_traffic_leases_reject_concurrent_batches_and_keep_shutdown_state_separate(self):
        self.active();self.table.lease={'pk':'traffic-lease','token':'other','expiresAt':1010}
        with self.assertRaises(RuntimeError):self.lab.handler({'action':'traffic','zone':'ap-south-1a','count':20},None)
        self.lab.handler({'action':'stop'},None)
        self.assertEqual(self.table.item['status'],'stopping')
        self.assertEqual(self.table.lease['token'],'other')
    def test_load_rejects_stale_or_unsafe_database_readings(self):
        action={'action':'traffic','zone':'ap-south-1a','count':5}
        for watch in [{'at':800,'findings':{}},{'at':990,'findings':{'locks':{}}}]:
            self.active(watch=watch)
            with self.assertRaises(ValueError):self.lab.handler(action,None)
        self.active()
        for cap in [{'rate':4},{'concurrency':5},{'concurrency':True}]:
            with self.assertRaises(ValueError):self.lab.handler({**action,**cap},None)
        self.assertFalse(self.table.lease)
    def test_start_sets_exactly_four_hours_and_repeat_does_not_extend(self):
        self.lab.handler({'action':'start'},None);self.assertEqual(self.table.item['deadline'],15400)
        with patch.object(self.lab.time,'time',return_value=2000):self.lab.handler({'action':'start'},None)
        self.assertEqual(self.table.item['deadline'],15400)
    def test_deadline_stops_both_servers_even_during_startup(self):
        self.active(status='starting',deadline=1000);self.lab.handler({'action':'tick'},None)
        self.assertEqual(self.ec2.stopped,['i-a','i-b']);self.assertEqual(self.table.item['status'],'stopping');self.assertEqual(self.db.stops,0)
    def test_database_stops_only_after_servers_have_stopped(self):
        self.active(status='stopping')
        for i in self.ec2.fleet:i['State']['Name']='stopped'
        self.lab.handler({'action':'tick'},None);self.assertEqual(self.db.stops,1)
        self.db.state='stopped';self.lab.handler({'action':'tick'},None);self.assertEqual(self.table.item['status'],'off')
    def test_missing_state_does_not_leave_running_servers_unbounded(self):
        self.lab.handler({'action':'tick'},None);self.assertEqual(self.ec2.stopped,['i-a','i-b'])
    def test_fault_rejects_foreign_instance(self):
        self.active()
        with self.assertRaises(ValueError):self.lab.handler({'action':'fault','instanceId':'i-unrelated'},None)
        self.assertFalse(self.ec2.stopped)
    def test_fault_restore_never_restarts_after_session_expiry(self):
        self.active(deadline=1000,fault={'instanceId':'i-a','restoreAt':990})
        self.ec2.fleet[0]['State']['Name']='stopped'
        self.lab.handler({'action':'tick'},None);self.assertFalse(self.ec2.started);self.assertEqual(self.table.item['status'],'stopping')
    def test_fault_has_two_minute_cloud_side_recovery(self):
        self.active();self.lab.handler({'action':'fault','instanceId':'i-a'},None)
        self.assertEqual(self.table.item['fault']['restoreAt'],1120);self.assertEqual(self.ec2.stopped,['i-a'])
        self.ec2.fleet[0]['State']['Name']='stopped'
        with patch.object(self.lab.time,'time',return_value=1121):self.lab.handler({'action':'tick'},None)
        self.assertEqual(self.ec2.started,['i-a'])
    def test_rds_automatic_restart_is_stopped_when_session_off(self):
        self.active(status='off')
        for i in self.ec2.fleet:i['State']['Name']='stopped'
        self.lab.handler({'action':'tick'},None);self.assertEqual(self.db.stops,1)
    def test_ec2_stop_error_keeps_shutdown_pending(self):
        self.active(deadline=1000)
        with patch.object(self.ec2,'stop_instances',side_effect=RuntimeError('temporary')):self.lab.handler({'action':'tick'},None)
        self.assertEqual(self.table.item['status'],'stopping');self.assertEqual(self.db.stops,0)

    def tick(self, sql=None, ready=True, now=1000):
        body={'nodes':[{'zone':'ap-south-1a','healthy':ready},{'zone':'ap-south-1b','healthy':True}],
              'database':sql or {'connected':True}}
        with patch.object(self.probe,'invoke',return_value={'Payload':io.BytesIO(json.dumps(body).encode())}), patch.object(self.lab.time,'time',return_value=now):
            self.lab.handler({'action':'tick'},None)
        return self.table.item['watch']['findings']
    def test_running_is_not_ready_and_missing_data_is_not_recovery(self):
        self.active(fault={'instanceId':'i-a','restoreAt':999})
        result=self.tick({'connected':True,'connections':80,'capacity':100,'blocked':1,'slow':1,'readonly':True,'deadlocks':1},False)
        self.assertTrue({'connections','locks','slow','readonly','ap-south-1a'} <= result.keys())
        self.assertIsNotNone(self.table.item['fault'])
        self.assertIn('locks',self.tick({'connected':False},False,1060))
        self.assertIn('deadlock',self.tick({'connected':True,'deadlocks':2},True,1120))
        self.assertIsNone(self.table.item['fault'])
        self.assertTrue(any(e['since']==1000 and e['ended']==1120 for e in self.table.item['history']))
        self.assertFalse(self.ec2.stopped)
    def test_database_restarts_only_if_stopped_with_time_remaining(self):
        self.active(deadline=1300);self.db.state='stopped'
        self.assertIn('database',self.tick({'connected':False}))
        self.assertEqual(self.db.starts,0)
        self.active();self.tick({'connected':False})
        self.assertEqual(self.db.starts,1)
        self.db.state='available'
        self.assertIn('database',self.tick({'connected':False}))
        self.assertNotIn('database',self.tick())
    def test_controller_drill_cannot_mutate_session_or_resources(self):
        self.active()
        with patch.object(self.probe,'invoke',return_value={'Payload':io.BytesIO(b'{"simulated":true}')}) as call:
            self.lab.handler({'action':'drill','scenario':'lag','zone':'ap-south-1a','__dbRecovery':True},None)
            self.assertEqual(json.loads(call.call_args.kwargs['Payload']),{'__drill':True,'scenario':'lag','zone':'ap-south-1a'})
        self.assertEqual(self.table.item['version'],1)
        self.assertFalse(self.ec2.stopped or self.ec2.started or self.db.starts or self.db.stops)
    def test_experiment_checks_session_and_releases_traffic_lease(self):
        payload={'action':'trace','zone':'ap-south-1a','mode':'live','fault':True,'traceId':'a'*32}
        self.assertIn('error',self.lab.handler(payload,None))
        self.active()
        self.assertIn('error',self.lab.handler(payload,None))
        self.assertFalse(self.table.lease)
        self.tick()
        with patch.object(self.probe,'invoke',side_effect=RuntimeError('timeout')):
            with self.assertRaises(RuntimeError):self.lab.handler(payload,None)
        self.assertEqual(self.table.lease['expiresAt'],1000)
        self.table.lease={'expiresAt':1010}
        self.assertIn('error',self.lab.handler(payload,None))
        with patch.object(self.probe,'invoke',return_value={'Payload':io.BytesIO(json.dumps({'traceId':payload['traceId']}).encode())}):
            result=self.lab.handler({**payload,'mode':'demo'},None)
            self.assertIn('controllerMs',result)
        self.assertEqual(self.table.lease,{'expiresAt':1010})

if __name__=='__main__':unittest.main()
