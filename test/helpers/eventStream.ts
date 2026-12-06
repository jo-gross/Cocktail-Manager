/**
 * Calls the workspace event stream handler with a request/response pair that records the written chunks and can be
 * closed like a browser tab going away.
 */
import { EventEmitter } from 'node:events';
import type { NextApiRequest, NextApiResponse } from 'next';
import { workspaceEventsHandler } from '@lib/api/v1/events';

export function openStream(headers: Record<string, string>, workspaceId: string) {
  const req = Object.assign(new EventEmitter(), { method: 'GET', query: { workspaceId }, headers, body: undefined }) as unknown as NextApiRequest;
  const chunks: string[] = [];
  const state = { status: 200, headers: {} as Record<string, unknown>, headersSent: false, ended: false, json: undefined as unknown };
  const emitter = new EventEmitter();
  const res = Object.assign(emitter, {
    get statusCode() {
      return state.status;
    },
    set statusCode(code: number) {
      state.status = code;
    },
    get headersSent() {
      return state.headersSent;
    },
    status(code: number) {
      state.status = code;
      return res;
    },
    setHeader(name: string, value: unknown) {
      state.headers[name.toLowerCase()] = value;
      return res;
    },
    getHeader: (name: string) => state.headers[name.toLowerCase()],
    removeHeader: (name: string) => delete state.headers[name.toLowerCase()],
    writeHead(code: number, values: Record<string, unknown>) {
      state.status = code;
      for (const [name, value] of Object.entries(values)) state.headers[name.toLowerCase()] = value;
      state.headersSent = true;
      return res;
    },
    flushHeaders() {
      state.headersSent = true;
    },
    write(chunk: string) {
      chunks.push(chunk);
      return true;
    },
    json(data: unknown) {
      state.json = data;
      state.headersSent = true;
      res.end();
      return res;
    },
    end() {
      if (state.ended) return res;
      state.ended = true;
      state.headersSent = true;
      emitter.emit('close');
      return res;
    },
  }) as unknown as NextApiResponse;

  const done = Promise.resolve(workspaceEventsHandler(req, res)).then(async () => {
    if (process.env.API_COVERAGE_FILE) {
      const { recordInvocation } = await import('./apiCoverage');
      await recordInvocation(workspaceEventsHandler, 'GET', state.status);
    }
  });
  const events = (name: string) =>
    chunks
      .join('')
      .split('\n\n')
      .filter((block) => block.startsWith(`event: ${name}\n`))
      .map((block) => JSON.parse(block.split('\ndata: ')[1]!));
  return {
    state,
    chunks,
    done,
    events,
    /** The client goes away. */
    close: async () => {
      emitter.emit('close');
      await done;
    },
  };
}
