// A stand-in for a language model that follows a script, so the conversation loop can be driven
// into corners a real model reaches only by accident: no account, no cost, the same every run.

/**
 * @param {(step: number, request: object) => string | Array<[name: string, args?: unknown]>} script
 *   Called once per request to the model. A string ends the turn with that answer; a list makes
 *   the model ask for those tool calls.
 * @returns {{ session: object, seen: object }}
 *   `session` has the shape of a provider session of @tensorpass/aiconnect; `seen` records what the
 *   loop sent to the model.
 */
export function scriptedModel(script) {
  const seen = {
    requests: 0,
    requestChars: [], // size of the message list of each request: what the visitor's account pays for
    toolsOffered: [], // number of tools offered with each request
    toolResults: [], // the tool messages of the latest request, as the model would read them
  };

  const session = {
    providerId: 'scripted',
    model: 'scripted',
    async chat(request) {
      const step = seen.requests;
      seen.requests += 1;
      seen.requestChars.push(JSON.stringify(request.messages).length);
      seen.toolsOffered.push(request.tools?.length ?? 0);
      seen.toolResults = request.messages
        .filter((message) => message.role === 'tool')
        .map((message) => (typeof message.content === 'string' ? message.content : JSON.stringify(message.content)));

      const next = script(step, request);
      if (typeof next === 'string') {
        request.onText?.(next);
        return { message: { role: 'assistant', content: next }, finishReason: 'stop', model: 'scripted' };
      }
      const toolCalls = next.map(([name, args = {}], index) => ({ id: `call_${step}_${index}`, name, arguments: args }));
      return { message: { role: 'assistant', content: '', toolCalls }, finishReason: 'toolCalls', model: 'scripted' };
    },
  };

  return { session, seen };
}
