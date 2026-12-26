"""Temporary AWS Lambda: deliver the managed secret to the private schema initializer.

The secret never passes through the developer workstation or tool output.
Delete this function and its IAM role after initialization.
"""
import json
import os
import boto3


def handler(event, context):
    secret = json.loads(boto3.client('secretsmanager').get_secret_value(
        SecretId=os.environ['SECRET_ARN'])['SecretString'])
    result = boto3.client('lambda').invoke(
        FunctionName='resilio-demo-db-init',
        Payload=json.dumps({'username': secret['username'], 'password': secret['password']}).encode())
    payload = json.loads(result['Payload'].read())
    if result.get('FunctionError'):
        raise RuntimeError('Schema initializer failed: ' + str(payload.get('errorMessage', 'unknown error')))
    return payload
