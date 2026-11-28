import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const css = await readFile(new URL('../src/workspace/design-system/theme.css', import.meta.url), 'utf8');
// Comments may mention old selectors; only real rules count.
const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const declarationBlocks = (selectorPattern) => [...rules.matchAll(new RegExp(`(?:^|[}\\n])\\s*([^{}]*${selectorPattern}[^{}]*)\\{([^}]*)\\}`, 'g'))]
  .map((match) => ({ selector: match[1].trim(), body: match[2] }));
const blockWith = (selectorPattern, declarationPattern) => declarationBlocks(selectorPattern)
  .find((block) => declarationPattern.test(block.body));
const tokenBlock = (theme) => {
  const match = rules.match(new RegExp(`html:root\\[data-ws-theme='${theme}'\\]\\s*\\{([^}]*)\\}`));
  assert.ok(match, `${theme} token block exists`);
  return match[1];
};

test('both themes define a select chevron in their own colour and a shared disclosure mask', () => {
  const light = tokenBlock('light');
  const dark = tokenBlock('dark');
  const lightChevron = light.match(/--ws-select-chevron:\s*url\("data:image\/svg\+xml,([^"]+)"\)/);
  const darkChevron = dark.match(/--ws-select-chevron:\s*url\("data:image\/svg\+xml,([^"]+)"\)/);
  assert.ok(lightChevron, 'light theme defines --ws-select-chevron');
  assert.ok(darkChevron, 'dark theme defines --ws-select-chevron');
  assert.notEqual(lightChevron[1], darkChevron[1], 'chevron colour differs per theme so it stays visible on both surfaces');
  assert.match(lightChevron[1], /stroke='%2352525b'/, 'light chevron uses the light muted ink');
  assert.match(darkChevron[1], /stroke='%23a1a1aa'/, 'dark chevron uses the dark muted ink');
  assert.match(light, /--ws-chevron-mask:\s*url\("data:image\/svg\+xml,/);
});

test('single-choice select drops the OS arrow and reserves room for the custom chevron', () => {
  const block = blockWith('select:not\\(\\[multiple\\], \\[size\\]:not\\(\\[size=\'1\'\\]\\)\\)', /appearance:\s*none/);
  assert.ok(block, 'appearance: none rule for single selects exists');
  assert.match(block.selector, /\.workspace-shell/);
  assert.match(block.selector, /\.ws-modal/);
  assert.match(block.body, /-webkit-appearance:\s*none/);
  assert.match(block.body, /background-image:\s*var\(--ws-select-chevron\)/);
  assert.match(block.body, /background-position:\s*right 10px center/);
  assert.match(block.body, /background-repeat:\s*no-repeat/);
  const paddingRight = Number(block.body.match(/padding-right:\s*(\d+)px/)?.[1]);
  const chevronSize = Number(block.body.match(/background-size:\s*(\d+)px/)?.[1]);
  assert.ok(paddingRight >= 10 + chevronSize + 6, `text keeps clear of the chevron (padding-right ${paddingRight}px)`);
});

test('select keeps focus, disabled and coarse-pointer states', () => {
  assert.ok(blockWith('select:focus-visible', /outline:\s*2px solid var\(--ws-focus\)/), 'focus-visible outline');
  const disabled = blockWith('select:disabled', /cursor:\s*not-allowed/);
  assert.ok(disabled, 'disabled select rule');
  assert.match(disabled.body, /color:\s*var\(--ws-muted\)/);
  assert.match(disabled.body, /opacity:\s*1/, 'disabled text is not faded further');
  assert.match(rules, /@media \(pointer: coarse\)\s*\{\s*html \.workspace-shell select,\s*html \.ws-modal select\s*\{\s*min-height:\s*44px/);
});

test('select is styled in one place: no other theme rule restyles every panel select', () => {
  assert.doesNotMatch(rules, /\.ws-preferences select/, 'sidebar preference select uses the shared rule');
  assert.doesNotMatch(rules, /:is\(input:not\(\[type='checkbox'\]\):not\(\[type='radio'\]\), select, textarea\)/, 'select left the text-input rule');
  assert.doesNotMatch(rules, /\.yf-sort select\s*\{/, 'file sort select uses the shared rule');
  const selectRules = declarationBlocks('select').filter((block) => /(^|,|\s)select(\s*,|\s*$|:is|:not)/m.test(block.selector));
  const looksRestyled = selectRules.filter((block) => /(^|;|\s)(background|border|border-radius|padding)\s*:/.test(block.body)
    // Shared invalid/disabled state rules for every field stay; `select:disabled` in the shared block outranks the latter.
    && !/aria-invalid|:disabled|forced|CanvasText|\.auth-form|\.inline-form/.test(block.selector + block.body));
  assert.deepEqual(looksRestyled.map((block) => block.selector), ['html .workspace-shell select,\nhtml .ws-modal select'], 'exactly one base select box rule');
});

test('disclosure summary hides the browser marker and shows one rotating chevron', () => {
  const base = blockWith('details > summary', /list-style:\s*none/);
  assert.ok(base, 'summary list-style: none');
  assert.match(base.selector, /:is\(\.workspace-shell, \.ws-modal\) details > summary$/);
  assert.match(base.body, /display:\s*flex/);
  assert.match(rules, /details > summary::-webkit-details-marker\s*\{\s*display:\s*none/);
  assert.match(rules, /details > summary::marker\s*\{\s*content:\s*''/);

  const chevron = blockWith('details > summary::after', /mask:\s*var\(--ws-chevron-mask\)/);
  assert.ok(chevron, 'chevron drawn with the shared mask');
  assert.match(chevron.body, /background-color:\s*currentColor/, 'chevron follows the theme text colour');
  assert.match(chevron.body, /transition:\s*transform/);

  const open = blockWith('details\\[open\\] > summary::after', /transform:\s*rotate\(180deg\)/);
  assert.ok(open, 'chevron rotates when open');
  assert.match(open.body, /content:\s*''/, 'open state also replaces older text arrows');
});

test('disclosure summary has hover and keyboard focus states', () => {
  assert.ok(blockWith(escape('details > summary:focus-visible'), /outline:\s*2px solid var\(--ws-focus\)/), 'summary focus-visible outline');
  assert.ok(blockWith(escape('details > summary:not(.ws-button):hover'), /background-color:\s*var\(--ws-surface-hover\)/), 'summary hover background');
  assert.ok(blockWith(escape('details > summary:is(:hover, :focus-visible)::after'), /opacity:\s*1/), 'chevron brightens on hover/focus');
});

test('summary variants share one rule set; old per-screen summary rules are gone', () => {
  const text = blockWith(escape('details > summary:not(.ws-button)'), /font-size:\s*13px/);
  assert.ok(text, 'text disclosure typography');
  assert.match(text.body, /font-weight:\s*600/);
  assert.match(text.body, /padding:\s*4px 8px/);

  assert.ok(blockWith(escape('details.ws-section > summary'), /padding:\s*14px 18px/), 'card disclosure header');
  assert.ok(blockWith(escape('details.ws-section[open] > summary'), /border-bottom:\s*1px solid var\(--ws-border\)/), 'open card separator');
  assert.ok(blockWith(escape('details.ws-history-values > summary'), /color:\s*var\(--ws-muted\)/), 'chart values toggle stays quiet');

  const listOptions = blockWith(escape('details.ws-list-options > summary'), /height:\s*36px/);
  assert.ok(listOptions, 'filter toggle keeps its 36px control box');
  assert.match(listOptions.body, /border:\s*1px solid var\(--ws-border\)/);

  for (const legacy of [
    /list-style-position:\s*inside/,
    /\.ws-list-options > summary::after\s*\{[^}]*content:\s*'▾'/,
    /details\.ws-disclosure > summary\s*\{[^}]*!important/,
    /details\.ws-section > summary\s*\{[^}]*!important/,
    /\.ws-section-body details > summary/,
    /(^|\n)\.ws-history-values summary/,
  ]) assert.doesNotMatch(rules, legacy, `legacy rule removed: ${legacy}`);

  const summaryAfterRules = declarationBlocks('summary::after').map((block) => block.selector);
  assert.ok(summaryAfterRules.length > 0);
  for (const selector of summaryAfterRules) {
    assert.match(selector, /:is\(\.workspace-shell, \.ws-modal\) details/, `chevron rule belongs to the shared set: ${selector}`);
  }
});

test('forced-colors mode keeps both chevrons visible', () => {
  const forced = rules.match(/@media \(forced-colors: active\)\s*\{\s*html :is\([^)]*\) select[\s\S]*?\n\}/);
  assert.ok(forced, 'forced-colors block for the controls');
  assert.match(forced[0], /appearance:\s*auto/);
  assert.match(forced[0], /forced-color-adjust:\s*none/);
  assert.match(forced[0], /background-color:\s*CanvasText/);
});
