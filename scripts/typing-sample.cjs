const assert = require('node:assert/strict');

const sample = '校订后的样本';

// The driver waits for a frame after each key. On a slow machine two
// adjacent edits can land in different ProseMirror history groups. Use
// the transaction clock, not Playwright round trips or the undo result.
async function typeSample(page, editor) {
  const finish = await editor.evaluateHandle(el => {
    const stamps = [];
    const record = ({ transaction }) => {
      if (transaction.docChanged) stamps.push(transaction.time);
    };
    el.editor.on('transaction', record);
    return () => {
      el.editor.off('transaction', record);
      return stamps;
    };
  });
  const times = [];
  for (const char of sample) {
    const now = Date.now();
    await page.keyboard.insertText(char);
    await page.evaluate(() => new Promise(requestAnimationFrame));
    times.push(Date.now() - now);
  }
  const stamps = await finish.evaluate(stop => stop());
  await finish.dispose();
  assert.equal(stamps.length, sample.length, 'one document change per input');
  const gaps = stamps.slice(1).map((t, i) => t - stamps[i]);
  return { input: times.sort((a, b) => a - b)[3], gaps };
}

async function undoSample(page, editor, gaps) {
  // Default history.newGroupDelay is 500 ms. For uninterrupted input,
  // require a single undo as before. Check every intermediate prefix too.
  const starts = [0];
  gaps.forEach((gap, i) => { if (gap > 500) starts.push(i + 1); });
  for (const start of starts.reverse()) {
    await page.keyboard.press('Control+z');
    if (start) {
      const prefix = await editor.evaluate((el, length) => {
        const text = el.editor.state.doc.textContent;
        const at = text.indexOf('中段标记');
        return text.slice(at - length, at);
      }, start);
      assert.equal(prefix, sample.slice(0, start), 'undo one typing group');
    }
  }
}

module.exports = { typeSample, undoSample };
