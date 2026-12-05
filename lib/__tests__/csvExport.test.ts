import { describe, expect, it } from 'vitest';
import { buildCsv, csvField, csvSeparator } from '../csvExport';

const rows = [
  ['Erledigt', 'Name', 'Menge', 'Einheit'],
  [true, 'Weißer Rum', 1234.5, 'Flasche'],
  [false, 'Gin; "Dry"', 0.7, 'cl'],
];

describe('buildCsv', () => {
  it('German UI: semicolons, decimal commas, BOM and CRLF', () => {
    const csv = buildCsv(rows, { locale: 'de' });
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv.slice(1).split('\r\n')).toEqual(['Erledigt;Name;Menge;Einheit', 'true;Weißer Rum;1234,50;Flasche', 'false;"Gin; ""Dry""";0,70;cl', '']);
  });

  it('English UI: commas and decimal points; quotes fields with commas', () => {
    const csv = buildCsv([...rows, [true, 'Lime, fresh', 2, 'pcs']], { locale: 'en-GB' });
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv.slice(1).split('\r\n')).toEqual([
      'Erledigt,Name,Menge,Einheit',
      'true,Weißer Rum,1234.50,Flasche',
      'false,"Gin; ""Dry""",0.70,cl',
      'true,"Lime, fresh",2.00,pcs',
      '',
    ]);
  });

  it('quotes line breaks, leaves empty cells empty and neutralizes formulas', () => {
    const csv = buildCsv([['a\nb', null, '=SUM(A1:A2)', '-1', 3]], { locale: 'de', number: { maximumFractionDigits: 0 } });
    expect(csv.slice(1)).toBe(`"a\nb";;'=SUM(A1:A2);'-1;3\r\n`);
  });

  it('picks the separator from the language', () => {
    expect(csvSeparator('de')).toBe(';');
    expect(csvSeparator('de-AT')).toBe(';');
    expect(csvSeparator('en')).toBe(',');
    expect(csvField('plain', ',')).toBe('plain');
    expect(csvField('a,b', ';')).toBe('a,b');
    expect(csvField('a;b', ';')).toBe('"a;b"');
  });
});
