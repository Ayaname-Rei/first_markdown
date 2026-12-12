import React, { memo } from 'react';
import katex from 'katex';

export default memo(function Formula({ formula, displayMode }) {
  try {
    const html = katex.renderToString(String(formula || ''), {
      displayMode,
      output: 'mathml',
      strict: 'ignore',
      throwOnError: false,
    });
    return <span dangerouslySetInnerHTML={{ __html: html }} />;
  } catch {
    return <code>{formula}</code>;
  }
});
