/**
 * The terminal under the live views: what it writes on opening, drawing and closing, the keys
 * it reads and the resizes it hears, against fake streams that keep every write.
 */
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import {
  CODES,
  isQuit,
  isTerminal,
  openScreen,
  type TerminalInput,
  type TerminalOutput,
} from '../../../cli/terminal.js';

class FakeOutput extends EventEmitter implements TerminalOutput {
  readonly isTTY = true;
  columns: number | undefined = 40;
  rows: number | undefined = 6;
  written = '';
  write(text: string): boolean {
    this.written += text;
    return true;
  }
}

class FakeInput extends EventEmitter implements TerminalInput {
  raw: boolean[] = [];
  flowing = false;
  constructor(readonly isTTY = true) {
    super();
  }
  setRawMode(on: boolean): this {
    this.raw.push(on);
    return this;
  }
  resume(): this {
    this.flowing = true;
    return this;
  }
  pause(): this {
    this.flowing = false;
    return this;
  }
}

describe('openScreen', () => {
  it('enters the alternate screen and hides the cursor, and puts both back on close', () => {
    const output = new FakeOutput();
    const screen = openScreen(undefined, output);
    expect(output.written.startsWith(`${CODES.enter}${CODES.hideCursor}`)).toBe(true);
    output.written = '';
    screen.close();
    expect(output.written).toBe(`${CODES.showCursor}${CODES.leave}`);
  });

  it('closes once, however often it is told to', () => {
    const output = new FakeOutput();
    const input = new FakeInput();
    const screen = openScreen(input, output);
    screen.close();
    const after = output.written;
    screen.close();
    expect(output.written).toBe(after);
    expect(input.raw).toEqual([true, false]);
  });

  it('reads keys in raw mode while open, and gives the keyboard back on close', () => {
    const output = new FakeOutput();
    const input = new FakeInput();
    const keys: string[] = [];
    const screen = openScreen(input, output, { key: (key) => keys.push(key) });
    expect(input.raw).toEqual([true]);
    expect(input.flowing).toBe(true);
    input.emit('data', Buffer.from('q'));
    input.emit('data', 'x');
    screen.close();
    input.emit('data', 'z');
    expect(keys).toEqual(['q', 'x']);
    expect(input.raw).toEqual([true, false]);
    expect(input.flowing).toBe(false);
    expect(input.listenerCount('data')).toBe(0);
  });

  it('leaves input alone when it is not a terminal', () => {
    const input = new FakeInput(false);
    const screen = openScreen(input, new FakeOutput());
    expect(input.raw).toEqual([]);
    expect(input.listenerCount('data')).toBe(0);
    screen.close();
    expect(input.raw).toEqual([]);
  });

  it('tells of a resize while open, with the new size, and not after', () => {
    const output = new FakeOutput();
    const sizes: string[] = [];
    const screen = openScreen(undefined, output, {
      resize: () => sizes.push(`${screen.columns}x${screen.rows}`),
    });
    output.columns = 100;
    output.rows = 30;
    output.emit('resize');
    screen.close();
    output.emit('resize');
    expect(sizes).toEqual(['100x30']);
    expect(output.listenerCount('resize')).toBe(0);
  });

  it('says 80 by 24 when the terminal does not say its size', () => {
    const output = new FakeOutput();
    output.columns = undefined;
    output.rows = 0;
    const screen = openScreen(undefined, output);
    expect([screen.columns, screen.rows]).toEqual([80, 24]);
  });

  it('draws from the top, clearing each line, and clears what is below', () => {
    const output = new FakeOutput();
    const screen = openScreen(undefined, output);
    output.written = '';
    screen.draw(['one', 'two']);
    expect(output.written).toBe(
      `${CODES.home}${CODES.clearLine}one\r\n${CODES.clearLine}two\r\n${CODES.clearBelow}`,
    );
  });

  it('draws no more lines than the screen has, and clears nothing below a full screen', () => {
    const output = new FakeOutput();
    output.rows = 2;
    const screen = openScreen(undefined, output);
    output.written = '';
    screen.draw(['one', 'two', 'three']);
    expect(output.written).toBe(`${CODES.home}${CODES.clearLine}one\r\n${CODES.clearLine}two`);
  });

  it('shows a control character in a line instead of obeying it, and keeps its own colours', () => {
    const output = new FakeOutput();
    const screen = openScreen(undefined, output);
    output.written = '';
    screen.draw(['\u001b[2Jgone', '\u001b[1mbold\u001b[22m']);
    expect(output.written).toContain('^[[2Jgone');
    expect(output.written).toContain('\u001b[1mbold\u001b[22m');
  });

  it('draws nothing once closed', () => {
    const output = new FakeOutput();
    const screen = openScreen(undefined, output);
    screen.close();
    output.written = '';
    screen.draw(['late']);
    expect(output.written).toBe('');
  });
});

describe('isQuit', () => {
  it('quits on q, Q, Ctrl-C and Ctrl-D, and on nothing else', () => {
    for (const key of ['q', 'Q', '\u0003', '\u0004', 'x\u0003']) expect(isQuit(key)).toBe(true);
    for (const key of ['x', ' ', '\u001b[A', 'qq', '\r']) expect(isQuit(key)).toBe(false);
  });
});

describe('isTerminal', () => {
  it('takes a stream that says it is a terminal, and nothing else', () => {
    expect(isTerminal(new FakeOutput())).toBe(true);
    expect(isTerminal({ write() {}, on() {} })).toBe(false);
    expect(isTerminal(undefined)).toBe(false);
  });
});
