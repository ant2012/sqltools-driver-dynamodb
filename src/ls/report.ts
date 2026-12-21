/**
 * Error reports from the SQLTools language server, where the driver runs.
 *
 * The language server can't read VS Code settings, so it only scrubs a failure and sends it to
 * the extension (src/extension.ts), which decides whether to report it to Sentry.
 */
import { connectionStrings, scrub, type ErrorReportPayload } from '../error-reports';

type Send = (payload: ErrorReportPayload) => void;
let send: Send | undefined;

/** Set by the language server plugin (src/ls/plugin.ts). */
export function setReportSink(sink: Send | undefined): void {
  send = sink;
}

/** Errors the AWS SDK raises for credentials, time-outs and cancelled requests. */
const EXPECTED_NAMES = new Set(['CredentialsProviderError', 'ProviderError', 'TokenProviderError', 'TimeoutError', 'AbortError']);

/** Network and TLS failures, and an endpoint that isn't a valid URL: the user's setup, not a bug. */
const EXPECTED_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'ERR_INVALID_URL',
  'CERT_HAS_EXPIRED',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
]);

/**
 * True for outcomes that aren't bugs: any error DynamoDB answered with (it carries `$metadata`),
 * missing or rejected credentials, and network failures. Everything else is reported.
 */
export function isExpected(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const e = error as Error & { $metadata?: unknown; $fault?: unknown; code?: unknown; cause?: { code?: unknown } };
  if (e.$metadata !== undefined || e.$fault !== undefined) return true;
  if (EXPECTED_NAMES.has(e.name)) return true;
  return EXPECTED_CODES.has(String(e.code)) || EXPECTED_CODES.has(String(e.cause?.code));
}

/** The stack's frame lines only: its first line repeats the unscrubbed message. */
function frames(stack: string | undefined): string | undefined {
  return stack
    ?.split('\n')
    .filter((line) => /^\s*at /.test(line))
    .join('\n');
}

/** Sends an unexpected failure to the extension. Never throws. */
export function reportError(error: unknown, where: string, connection: unknown): void {
  try {
    if (!send || isExpected(error)) return;
    const err = error instanceof Error ? error : new Error(String(error));
    send({
      where,
      name: err.name || 'Error',
      message: scrub(err.message, connectionStrings(connection)),
      stack: frames(err.stack),
    });
  } catch {
    // Reporting must never break the driver.
  }
}
