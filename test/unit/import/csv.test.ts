import { describe, expect, it } from 'vitest';
import { CsvTable, parseCsv } from '../../../library/import/csv.js';

describe('parseCsv', () => {
  it('splits fields on commas and records on line breaks', () => {
    expect(parseCsv('a,b,c\n1,2,3\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
  });

  it('reads CRLF, LF and a lone CR alike', () => {
    expect(parseCsv('a,b\r\n1,2\r3,4\n5,6')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
      ['5', '6'],
    ]);
  });

  it('keeps commas, line breaks and doubled quotes inside quotes', () => {
    expect(parseCsv('"a, b","line one\r\nline two","she said ""hi"""\n')).toEqual([
      ['a, b', 'line one\r\nline two', 'she said "hi"'],
    ]);
  });

  it('keeps empty fields, quoted or not, and a trailing empty field', () => {
    expect(parseCsv('a,,""\n,b,\n')).toEqual([
      ['a', '', ''],
      ['', 'b', ''],
    ]);
  });

  it('drops a byte-order mark and blank lines', () => {
    expect(parseCsv('﻿id,name\n\n1,x\r\n\r\n')).toEqual([
      ['id', 'name'],
      ['1', 'x'],
    ]);
  });

  it('keeps a stray quote inside an unquoted field as a character', () => {
    expect(parseCsv('5" screen,ok\n')).toEqual([['5" screen', 'ok']]);
  });

  it('reads an unclosed quote to the end of the text rather than refusing', () => {
    expect(parseCsv('a,"never closed\nb,c')).toEqual([['a', 'never closed\nb,c']]);
  });

  it('keeps text after a closing quote in the same field', () => {
    expect(parseCsv('"quoted" tail,x')).toEqual([['quoted tail', 'x']]);
  });

  it('reads nothing from empty text', () => {
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('\n\r\n')).toEqual([]);
  });
});

describe('CsvTable', () => {
  const table = new CsvTable(
    ' Issue Key ,Labels,Labels,Description\nPROJ-1, a ,b,"  indented\n  text"\nPROJ-2,,,\n',
  );

  it('reads the header, trimmed, and the rows', () => {
    expect(table.header).toEqual(['Issue Key', 'Labels', 'Labels', 'Description']);
    expect(table.rows).toHaveLength(2);
  });

  it('matches column names without case', () => {
    expect(table.has('issue key')).toBe(true);
    expect(table.has('ISSUE KEY')).toBe(true);
    expect(table.has('Summary')).toBe(false);
  });

  it('gets the first non-empty value among the names, trimmed', () => {
    const [first, second] = table.rows as [string[], string[]];
    expect(table.get(first, 'Issue key')).toBe('PROJ-1');
    expect(table.get(first, 'Summary', 'Labels')).toBe('a');
    expect(table.get(second, 'Labels')).toBe('');
    expect(table.get(second, 'Summary')).toBe('');
  });

  it('gets every value of a repeated column', () => {
    const [first, second] = table.rows as [string[], string[]];
    expect(table.all(first, 'labels')).toEqual(['a', 'b']);
    expect(table.all(second, 'labels')).toEqual([]);
    expect(table.all(first, 'Summary')).toEqual([]);
  });

  it('gives a value untrimmed when asked for it raw', () => {
    const [first] = table.rows as [string[]];
    expect(table.raw(first, 'Description')).toBe('  indented\n  text');
    expect(table.raw(first, 'Summary')).toBe('');
    expect(table.raw(['PROJ-3'], 'Description')).toBe('');
  });

  it('reads a short row as empty past its end', () => {
    expect(table.get(['PROJ-3'], 'Labels')).toBe('');
  });

  it('has no header and no rows for empty text', () => {
    const empty = new CsvTable('');
    expect(empty.header).toEqual([]);
    expect(empty.rows).toEqual([]);
    expect(empty.has('ID')).toBe(false);
  });
});
