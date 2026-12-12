let initialized = false;
let cancelled = false;
let document;
process.on('message', message => {
  const respond = result => process.send({ jsonrpc: '2.0', id: message.id, result });
  switch (message.method) {
    case 'initialize':
      if (!message.params.initializationOptions.editorInfo) process.exit(1);
      respond({ capabilities: { inlineCompletionProvider: true } });
      break;
    case 'initialized': initialized = true; break;
    case 'checkStatus':
      respond({ status: !initialized ? 'unexpected' : process.env.TE2_TEST_COPILOT_AUTH === '1' ? 'OK' : 'NotSignedIn' });
      break;
    case 'textDocument/didOpen': document = message.params.textDocument; break;
    case 'textDocument/didChange':
      document = { ...document, ...message.params.textDocument, text: message.params.contentChanges[0].text };
      break;
    case 'textDocument/inlineCompletion':
      respond({ items: [{ insertText: document?.text, command: { command: 'should.not.run' } }] });
      break;
    case '$/cancelRequest': cancelled = true; break;
    case 'test.cancelled': respond(cancelled); break;
    case 'shutdown': respond(null); break;
    case 'exit': process.exit(0); break;
  }
});
