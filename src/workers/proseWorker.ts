/**
 * Tier 1 analysis worker.
 *
 * The main thread posts `{ seq, text, customWords }`; the worker replies with
 * `{ seq, ok, result }` (or `{ seq, ok: false, error }`). `seq` lets the
 * store drop results from runs that a newer edit has already superseded.
 */
import { analyze, type AnalysisResult } from "../lib/prose/analyze";

interface WorkerRequest {
  seq: number;
  text: string;
  customWords?: string[];
}

interface WorkerResponse {
  seq: number;
  ok: boolean;
  result?: AnalysisResult;
  error?: string;
}

const ctx = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerResponse) => void;
};

ctx.onmessage = (event) => {
  const { seq, text, customWords } = event.data;
  try {
    const result = analyze(text, customWords ?? []);
    ctx.postMessage({ seq, ok: true, result });
  } catch (err) {
    // Never take the editor down with the analysis: report and move on.
    ctx.postMessage({
      seq,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};