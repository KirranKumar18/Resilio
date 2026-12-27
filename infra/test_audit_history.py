import datetime as dt
import json
import sys
import unittest
from unittest.mock import patch, Mock
with patch.dict(sys.modules, {'boto3':Mock()}):
    import audit_history as audit

NOW=dt.datetime(2026,12,27,12,tzinfo=dt.timezone.utc)

def event(service='ec2', params=None, **changes):
    raw={'awsRegion':'ap-south-1','userIdentity':{'type':'AssumedRole','arn':'secret',
        'sessionContext':{'sessionIssuer':{'userName':'resilio-phase1-controller'}}},
        'requestParameters':params if params is not None else {'instancesSet':{'items':[{'instanceId':'i-04f83bc29838d15c3'},{'instanceId':'foreign'}]}},
        'sourceIPAddress':'secret','responseElements':{'value':'secret'},**changes}
    return {'EventId':'test','EventTime':NOW,'EventSource':service+'.amazonaws.com','EventName':'StopInstances',
            'CloudTrailEvent':json.dumps(raw),'Username':'secret'}

class AuditTests(unittest.TestCase):
    def setUp(self):
        audit._cache.clear()
    def test_only_summary_is_exposed(self):
        summary=audit.summarize(event(errorCode='Denied',errorMessage='secret'))
        self.assertEqual(summary['targets'],['Server A'])
        self.assertEqual(summary['actor'],'Lab controller')
        self.assertTrue(summary['failed'])
        self.assertNotIn('secret',json.dumps(summary))
        self.assertNotIn('foreign',json.dumps(summary))
    def test_exact_resource_matches(self):
        for item in [event(awsRegion='other'),event(readOnly=True),event('iam'),
                     event('lambda',{'functionName':'resilio-demo-api-foreign'}),
                     event('rds',{'dBInstanceIdentifier':'unrelated'}),event(params={})]:
            self.assertIsNone(audit.summarize(item))
        self.assertEqual(audit.summarize(event('rds',{'dBInstanceIdentifier':'resilio-demo-postgres'}))['targets'],['Primary database'])
        self.assertEqual(audit.summarize(event('lambda',{'functionName':'resilio-demo-api'}))['targets'],['Storefront router'])
    @patch.object(audit.time,'sleep')
    def test_pagination_redaction_and_cache(self,sleep):
        client=Mock()
        client.lookup_events.side_effect=[{'Events':[event()],'NextToken':'next'},{'Events':[event(),event(params={})]}]
        with patch.object(audit.boto3,'client',return_value=client) as factory:
            data=audit.history('2026-12-26',NOW)
            self.assertIs(data,audit.history('2026-12-26',NOW))
            factory.assert_called_once_with('cloudtrail',region_name='ap-south-1')
        self.assertEqual(client.lookup_events.call_count,2)
        self.assertEqual(client.lookup_events.call_args.kwargs['NextToken'],'next')
        self.assertEqual(len(data['events']),1)
        self.assertFalse(data['partial'])
        self.assertNotIn('secret',json.dumps(data))
        self.assertTrue(data['start'].endswith('00:00:00+05:30'))
    @patch.object(audit.time,'sleep')
    def test_bounded_results_and_bad_date(self,sleep):
        client=Mock()
        client.lookup_events.return_value={'Events':[],'NextToken':'next'}
        with patch.object(audit.boto3,'client',return_value=client):
            self.assertTrue(audit.history('',NOW)['partial'])
            self.assertEqual(client.lookup_events.call_count,8)
            for day in ['2026-12-28','2025-01-01','bad']:
                with self.assertRaises(ValueError):audit.history(day,NOW)
