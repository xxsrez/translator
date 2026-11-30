export const STORAGE_KEY = "translator.conversation.v1";

// Persist only the text and metadata needed to restore the conversation.
export function encodeConversation({ target, second, segments, view }) {
  return JSON.stringify({
    version: 1,
    target,
    second,
    view,
    segments: segments.map(segment => ({
      state: segment.state,
      text: segment.text,
      languages: segment.languages,
      sourceLanguage: segment.sourceLanguage || null,
      failureReason: segment.failureReason || null,
      outputs: [...segment.outputs].map(([language, result]) => [language, {
        state: result.state,
        text: result.text,
        sourceLanguage: result.sourceLanguage || null,
        numberMismatch: !!result.numberMismatch,
        reason: result.reason || null,
      }]),
    })),
  });
}

export function decodeConversation(raw) {
  const data = JSON.parse(raw);
  if (!data || data.version !== 1 || typeof data.target !== "string" ||
      typeof data.second !== "string" || !Array.isArray(data.segments)) throw new Error("invalid_storage");
  const segments = data.segments.map(item => {
    if (!item || !["transcribing", "complete", "failed"].includes(item.state) ||
        typeof item.text !== "string" || !Array.isArray(item.languages) ||
        item.languages.some(language => typeof language !== "string") || !Array.isArray(item.outputs)) throw new Error("invalid_storage");
    const outputs = new Map();
    for (const entry of item.outputs) {
      if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string" ||
          !entry[1] || !["pending", "done", "failed"].includes(entry[1].state) ||
          (entry[1].state === "done" && typeof entry[1].text !== "string")) throw new Error("invalid_storage");
      const result = entry[1].state === "pending" ? { state: "failed", reason: "translation_interrupted" } : {
        state: entry[1].state,
        text: entry[1].text,
        sourceLanguage: typeof entry[1].sourceLanguage === "string" ? entry[1].sourceLanguage : null,
        numberMismatch: entry[1].numberMismatch === true,
        reason: typeof entry[1].reason === "string" ? entry[1].reason : null,
      };
      outputs.set(entry[0], result);
    }
    return {
      state: item.state === "transcribing" ? "failed" : item.state,
      text: item.text,
      languages: item.languages,
      sourceLanguage: typeof item.sourceLanguage === "string" ? item.sourceLanguage : null,
      failureReason: item.state === "transcribing" ? "transcription_interrupted" : item.failureReason,
      outputs,
    };
  });
  return { target: data.target, second: data.second, segments, view: data.view || {} };
}
