import datetime
import io
import json
import unittest
from unittest.mock import patch
from database_recovery import Recovery, RESTORE_ID

class Missing(Exception): pass

class Table:
    def __init__(self): self.item={}
    def get_item(self, **kw): return {'Item':dict(self.item)}
    def put_item(self, **kw):
        if self.item and kw['ExpressionAttributeValues'][':v'] != self.item['version']: raise RuntimeError('conflict')
        self.item=dict(kw['Item'])

class RDS:
    class exceptions: DBInstanceNotFoundFault=Missing
    def __init__(self):
        self.source={'DBInstanceIdentifier':'source','DBInstanceStatus':'available','AvailabilityZone':'ap-south-1a',
                     'MultiAZ':False,'BackupRetentionPeriod':1,'LatestRestorableTime':datetime.datetime.fromtimestamp(999,datetime.timezone.utc),
                     'DBInstanceClass':'db.t4g.micro','DBSubnetGroup':{'DBSubnetGroupName':'private'},
                     'VpcSecurityGroups':[{'VpcSecurityGroupId':'sg-private'}]}
        self.clone=None;self.restores=[];self.deletes=[];self.reboots=[]
    def describe_db_instances(self,DBInstanceIdentifier):
        db=self.source if DBInstanceIdentifier=='source' else self.clone
        if not db: raise Missing()
        return {'DBInstances':[db]}
    def restore_db_instance_to_point_in_time(self,**kwargs):
        self.restores.append(kwargs)
        self.clone={'DBInstanceIdentifier':RESTORE_ID,'DBInstanceStatus':'creating','AvailabilityZone':'ap-south-1b',
                    'TagList':kwargs['Tags'],'Endpoint':{'Address':'restore.example'}}
    def delete_db_instance(self,**kwargs): self.deletes.append(kwargs);self.clone=None
    def reboot_db_instance(self,**kwargs):self.reboots.append(kwargs)

class Functions:
    def __init__(self):self.calls=[];self.checkout={'accessPending':True}
    def invoke(self,**kwargs):
        event=json.loads(kwargs['Payload']);self.calls.append(event)
        result={'check':{'ready':True},'prepare':{'restoreAt':1005},'erase':{'markerRemoved':True},'verify':{'restoredMarkerPresent':True},'probe':{'connected':True},'checkout':self.checkout}[event['action']]
        return {'Payload':io.BytesIO(json.dumps(result).encode())}

class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.rds=RDS();self.table=Table();self.functions=Functions()
        self.job=Recovery(self.rds,self.table,self.functions,'source','router',{'status':'running','deadline':10000})
    def step(self,now):
        with patch('database_recovery.time.time',return_value=now):self.job.tick()
    def start(self,kind='pitr'):
        with patch('database_recovery.time.time',return_value=1000):return self.job.start(kind)
    def test_real_restore_workflow_waits_for_backup_verifies_marker_and_cleans_copy(self):
        self.start();self.step(1001);self.assertEqual(self.table.item['phase'],'waiting-backup')
        self.step(1006);self.assertEqual(len(self.functions.calls),2)
        self.rds.source['LatestRestorableTime']=datetime.datetime.fromtimestamp(1006,datetime.timezone.utc)
        self.step(1007);self.assertEqual(self.functions.calls[-1]['action'],'erase')
        self.step(1008);self.assertEqual(self.rds.restores[0]['AvailabilityZone'],'ap-south-1b');self.assertFalse(self.rds.restores[0]['PubliclyAccessible'])
        self.step(1009);self.assertEqual(len(self.rds.restores),1)
        self.rds.clone['DBInstanceStatus']='available';self.step(1010);self.step(1011)
        self.assertTrue(self.table.item['recoveredMarker']);self.step(1012);self.step(1013)
        self.assertEqual(self.table.item['phase'],'complete');self.assertEqual(self.rds.deletes[0]['DBInstanceIdentifier'],RESTORE_ID)
    def test_single_az_prevents_reboot_and_foreign_restore_is_never_deleted(self):
        with self.assertRaises(ValueError):self.start('failover')
        self.assertFalse(self.rds.reboots)
        self.start();self.table.item.update(phase='cleanup');self.rds.clone={'DBInstanceIdentifier':RESTORE_ID,'DBInstanceStatus':'available','TagList':[]}
        self.step(1001);self.assertFalse(self.rds.deletes);self.assertEqual(self.table.item['phase'],'failed')
    def test_new_restore_does_not_inherit_checkout_or_receipts(self):
        self.table.item={'version':5,'phase':'complete','checkoutRequested':True,'checkoutVerified':True,'orderId':'previous'}
        self.start()
        self.assertEqual(self.table.item['version'],6)
        self.assertFalse({'checkoutRequested','checkoutVerified','orderId'} & self.table.item.keys())
    def test_checkout_waits_for_copy_access_and_requires_persisted_order_before_cleanup(self):
        with patch('database_recovery.time.time',return_value=1000):self.job.start('pitr',checkout=True)
        self.step(1001)
        self.rds.source['LatestRestorableTime']=datetime.datetime.fromtimestamp(1006,datetime.timezone.utc)
        self.step(1007);self.step(1008)
        self.rds.clone['DBInstanceStatus']='available'
        self.step(1009);self.step(1010);self.step(1011)
        self.assertEqual(self.table.item['phase'],'checkout')
        self.assertTrue(self.table.item['checkoutAccessPending'])
        self.assertFalse(self.rds.deletes)
        self.functions.checkout={'status':201,'orderId':'RS-test','persisted':True,'retryVerified':True,'primaryUnaffected':True}
        self.step(1012);self.step(1013);self.step(1014)
        self.assertTrue(self.table.item['checkoutVerified'])
        self.assertTrue(self.table.item['cleanupComplete'])
        self.assertEqual(self.table.item['phase'],'complete')
    def test_failover_requires_actual_zone_switch_and_connection(self):
        self.rds.source['MultiAZ']=True;self.start('failover');self.step(1001);self.step(1002)
        self.assertEqual(self.table.item['phase'],'failing-over');self.assertEqual(len(self.rds.reboots),1)
        self.rds.source['AvailabilityZone']='ap-south-1b';self.step(1003)
        self.assertEqual(self.table.item['phase'],'complete');self.assertEqual(self.table.item['recoveredZone'],'ap-south-1b')
