import { parseCsv, toCsv } from './csv';

describe('CSV', () => {
  it('lit virgules, points-virgules, guillemets et retours à la ligne', () => {
    expect(parseCsv('a,b\n1,"x, y"\n')).toEqual([
      ['a', 'b'],
      ['1', 'x, y'],
    ]);
    expect(parseCsv('\uFEFFtitre;prix\r\n"Tente ""luxe""";25000\r\n')).toEqual([
      ['titre', 'prix'],
      ['Tente "luxe"', '25000'],
    ]);
    expect(parseCsv('a;b\n"ligne 1\nligne 2";2')).toEqual([
      ['a', 'b'],
      ['ligne 1\nligne 2', '2'],
    ]);
    expect(parseCsv('a,b\n\n1,2\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('refuse un guillemet non fermé', () => {
    expect(() => parseCsv('a\n"ouvert')).toThrow();
  });

  it('écrit un fichier relisible et neutralise les formules', () => {
    const out = toCsv(['titre', 'note'], [['Sono; 2 enceintes', '=HYPERLINK("x")']]);
    expect(parseCsv(out)).toEqual([
      ['titre', 'note'],
      ['Sono; 2 enceintes', `'=HYPERLINK("x")`],
    ]);
  });
});
