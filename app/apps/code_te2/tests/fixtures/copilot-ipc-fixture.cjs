let initialized = false;
let cancelled = false;
let document;
let authorized = process.env.TE2_TEST_COPILOT_AUTH === '1';
let pending = false;
process.on('message', message => {
  const respond = result => process.send({ jsonrpc: '2.0', id: message.id, result });
  switch (message.method) {
    case 'initialize':
      if (!message.params.initializationOptions.editorInfo) process.exit(1);
      respond({ capabilities: { inlineCompletionProvider: true } });
      break;
    case 'initialized': initialized = true; break;
    case 'checkStatus':
      respond({ status: !initialized ? 'unexpected' : authorized ? 'OK' : 'NotSignedIn' });
      break;
    case 'signIn':
      pending = true;
      respond({ status: 'PromptUserDeviceFlow', userCode: 'TEST-CODE', expiresIn: 900,
        verificationUri: 'https://github.com/login/device', deviceCode: 'private-fixture' });
      break;
    case 'signInConfirm':
      if (!pending) process.exit(2);
      pending = false;
      authorized = true;
      respond({ status: 'OK' });
      break;
    case 'signOut':
      authorized = false;
      respond({});
      break;
    case 'textDocument/didOpen': document = message.params.textDocument; break;
    case 'textDocument/didChange':
      document = { ...document, ...message.params.textDocument, text: message.params.contentChanges[0].text };
      break;
    case 'textDocument/inlineCompletion':
      if ('diagnostics' in message.params) process.exit(3);
      if (document?.text === 'next\nold') { respond({items:[]}); break; }
      if (document?.text === 'force error') {
        process.send({ jsonrpc: '2.0', id: message.id, error: { code: -32602, message: 'private detail' } });
        break;
      }
      respond({ trigger: message.params.context.triggerKind, items: [{ insertText: document?.text, command: { command: 'should.not.run' } }] });
      break;
    case 'textDocument/copilotInlineEdit': {
      const target = message.params.textDocument;
      const [issue] = message.params.diagnostics;
      if (issue) {
        require('node:assert/strict').deepEqual(message.params.diagnostics, [{
          severity:'error',source:'test',code:'E1',message:'Unknown name',
          range:{start:{line:1,character:0},end:{line:1,character:3}},
        }]);
      }
      const edit = { text:'new', range:{start:{line:1,character:0},end:{line:1,character:3}},
        command:{command:'untrusted'} };
      respond({edits:[
        {...edit, text:'other', textDocument:{...target,uri:'file:///different.ts'}},
        {...edit, text:'stale', textDocument:{...target,version:target.version-1}},
        {...edit, text:issue ? 'fixed' : 'new', textDocument:target},
      ]});
      break;
    }
    case '$/cancelRequest': cancelled = true; break;
    case 'test.cancelled': respond(cancelled); break;
    case 'shutdown': respond(null); break;
    case 'exit': process.exit(0); break;
  }
});
