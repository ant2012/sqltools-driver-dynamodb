import { describe, it, expect, afterEach } from 'vitest';
import { DynamoDBServiceException, ResourceNotFoundException } from '@aws-sdk/client-dynamodb';
import { isExpected, reportError, setReportSink } from '../../src/ls/report';
import type { ErrorReportPayload } from '../../src/error-reports';

function withSink() {
  const sent: ErrorReportPayload[] = [];
  setReportSink((p) => sent.push(p));
  return sent;
}

afterEach(() => setReportSink(undefined));

const withCode = (code: string, name = 'Error') => Object.assign(new Error(code), { name, code });

describe('isExpected', () => {
  it('treats any error DynamoDB answered with as expected', () => {
    expect(isExpected(new ResourceNotFoundException({ message: 'Requested resource not found', $metadata: {} }))).toBe(true);
    expect(isExpected(new DynamoDBServiceException({ name: 'InternalServerError', $fault: 'server', $metadata: {} }))).toBe(true);
    expect(isExpected(Object.assign(new Error('x'), { $metadata: { httpStatusCode: 400 } }))).toBe(true);
  });

  it('treats credential, time-out and cancel errors as expected', () => {
    for (const name of ['CredentialsProviderError', 'ProviderError', 'TokenProviderError', 'TimeoutError', 'AbortError']) {
      expect(isExpected(Object.assign(new Error('x'), { name }))).toBe(true);
    }
  });

  it('treats network, TLS and bad-endpoint errors as expected, also when wrapped', () => {
    for (const code of ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ERR_INVALID_URL', 'SELF_SIGNED_CERT_IN_CHAIN']) {
      expect(isExpected(withCode(code))).toBe(true);
    }
    expect(isExpected(Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } }))).toBe(true);
  });

  it('treats bugs as unexpected', () => {
    expect(isExpected(new TypeError("Cannot read properties of undefined (reading 'map')"))).toBe(false);
    expect(isExpected(new RangeError('Invalid array length'))).toBe(false);
    expect(isExpected(withCode('ERR_SOMETHING_ELSE'))).toBe(false);
    expect(isExpected('thrown string')).toBe(false);
    expect(isExpected(undefined)).toBe(false);
  });
});

describe('reportError', () => {
  it('sends an unexpected failure with a scrubbed message and only its frames', () => {
    const sent = withSink();
    const err = new TypeError(`bad value 'Movies' from https://dynamodb.example:8000 for my-profile`);
    err.stack = `TypeError: bad value 'Movies' from https://dynamodb.example:8000 for my-profile\n    at f (/x/out/ls/plugin.js:1:2)\n    at g (node:internal/x:3:4)`;
    reportError(err, 'getChildrenForItem', { region: 'eu-west-1', profile: 'my-profile', endpoint: 'https://dynamodb.example:8000' });

    expect(sent).toEqual([
      {
        where: 'getChildrenForItem',
        name: 'TypeError',
        message: 'bad value <str> from <conn> for <conn>',
        stack: '    at f (/x/out/ls/plugin.js:1:2)\n    at g (node:internal/x:3:4)',
      },
    ]);
    expect(JSON.stringify(sent)).not.toMatch(/Movies|my-profile|example/);
  });

  it('never sends access keys from the connection', () => {
    const sent = withSink();
    reportError(new Error('signature for AKIAEXAMPLE with SECRETEXAMPLE failed'), 'query', {
      accessKeyId: 'AKIAEXAMPLE',
      secretAccessKey: 'SECRETEXAMPLE',
    });
    expect(sent[0].message).toBe('signature for <conn> with <conn> failed');
  });

  it('wraps a thrown non-Error', () => {
    const sent = withSink();
    reportError(42, 'query', {});
    expect(sent[0]).toMatchObject({ name: 'Error', message: '42' });
  });

  it('falls back to "Error" for a nameless error', () => {
    const sent = withSink();
    const err = new Error('m');
    err.name = '';
    reportError(err, 'query', {});
    expect(sent[0].name).toBe('Error');
  });

  it('sends nothing for an expected failure', () => {
    const sent = withSink();
    reportError(withCode('ECONNREFUSED'), 'testConnection', {});
    expect(sent).toEqual([]);
  });

  it('sends nothing before the plugin sets a sink', () => {
    expect(() => reportError(new TypeError('x'), 'query', {})).not.toThrow();
  });

  it('never throws, even when sending fails', () => {
    setReportSink(() => {
      throw new Error('connection to the extension closed');
    });
    expect(() => reportError(new TypeError('x'), 'query', {})).not.toThrow();
  });

  it('handles an error without a stack', () => {
    const sent = withSink();
    const err = new TypeError('x');
    err.stack = undefined;
    reportError(err, 'query', {});
    expect(sent[0].stack).toBeUndefined();
  });
});
