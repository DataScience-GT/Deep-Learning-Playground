"""Trainspaces: one row per training run, stored in Django's local database.

Replaces the AWS path (DynamoDB TrainspaceTable + results JSON in the
dlp-executions S3 bucket) so training works locally with no AWS (#17).
"""
