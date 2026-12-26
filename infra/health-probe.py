"""Scheduled public HTTPS health check. Emits availability and latency to CloudWatch."""
import json
import os
import time
import urllib.request
import boto3


def handler(event, context):
    started = time.monotonic()
    healthy = 0
    try:
        with urllib.request.urlopen(os.environ['WEBSITE'].rstrip('/') + '/api/health', timeout=25) as response:
            body = json.load(response)
            healthy = int(response.status == 200 and body.get('database') == 'connected')
    except Exception:
        pass
    duration = (time.monotonic() - started) * 1000
    boto3.client('cloudwatch').put_metric_data(Namespace='ResilioDemo', MetricData=[
        {'MetricName': 'Healthy', 'Value': healthy, 'Unit': 'Count'},
        {'MetricName': 'HealthLatency', 'Value': duration, 'Unit': 'Milliseconds'},
    ])
    print(json.dumps({'healthy': healthy, 'durationMs': round(duration)}))
    return {'healthy': healthy}
