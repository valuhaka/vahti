import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, it } from 'node:test';
import { renderAbout, sourceKey } from '../src/render/about.ts';
import { renderLanding } from '../src/render/landing.ts';
import { RESERVED_SEGMENTS, SITE_ORIGIN } from '../src/render/layout.ts';
import { SITE_HOST, parseSite } from '../src/origin.ts';
import { loadCountySources, parseCountySources } from '../src/sources.ts';
import { VERSION, parseVersion } from '../src/version.ts';

const REPO = new URL('../..', import.meta.url).pathname;

describe('front page', () => {
  it('is five cards in order, with no data', () => {
    const page = renderLanding('fi');
    const hrefs = [...page.matchAll(/<a class="landing-card" href="([^"]+)">/g)].map((m) => m[1]);
    assert.deepEqual(hrefs, ['/eduskunta/', '/hyvinvointialueet/', '/kunnat/', '/puolueet/', '/edustajat/']);
    // The search results' table is there, empty, for src/client/search.ts to fill.
    assert.doesNotMatch(page, /id="votes"|<select|<td/);
    assert.match(page, /<tbody data-search-results><\/tbody>/);
  });

  it('ends with a full-width link to the open data', () => {
    assert.match(renderLanding('fi'), /<li class="landing-wide"><a class="landing-card landing-data" href="\/tietoa\/#open-data">[\s\S]*?Lataa data<\/span>/);
    assert.match(renderLanding('sv'), /href="\/sv\/tietoa\/#open-data">[\s\S]*?Ladda ner data/);
    assert.match(renderLanding('en'), /href="\/en\/tietoa\/#open-data">[\s\S]*?Get the data/);
  });

  it('links within its language', () => {
    const page = renderLanding('sv');
    assert.match(page, /href="\/sv\/puolueet\/"/);
    assert.match(page, /Riksdagen/);
  });
});

describe('footer', () => {
  it('links to the About page and the repository in every language', () => {
    assert.match(renderLanding('fi'), /<p>Käytämme avointa dataa\. <a href="\/tietoa\/">Lue lisää\.<\/a><\/p>/);
    assert.match(renderLanding('sv'), /<p>Vi använder öppna data\. <a href="\/sv\/tietoa\/">Läs mer\.<\/a><\/p>/);
    const en = renderLanding('en');
    assert.match(en, /<p>We use open data\. <a href="\/en\/tietoa\/">Read more\.<\/a><\/p>/);
    assert.match(en, /<a class="repo-link" href="https:\/\/github\.com\/valuhaka\/vahti"[^>]*>valuhaka\/vahti <svg class="github-mark"/);
  });
});

describe('sources', () => {
  const yaml = `sources:
  # a comment
  - id: a-aluevaltuusto
    org: a
    org_name_fi: A:n hyvinvointialue
    org_name_sv: A välfärdsområde
    org_kind: county
    platform: cloudnc
    base_url: https://a.cloudnc.fi/
    body_path: /fi-FI/Toimielimet/Aluevaltuusto
    since: 2025-06-01
  - id: b-aluevaltuusto
    org: b
    org_name_fi: B:n hyvinvointialue
    org_kind: county
    platform: tweb
    base_url: https://b.tweb.fi:8443
    since: 2025-06-01
    enabled: false
    note: robots.txt on b.tweb.fi disallows every crawler
  - id: c-aluevaltuusto
    org: c
    org_name_fi: C:n hyvinvointialue
    org_kind: county
    platform: mfiles
    base_url: https://mfiles.c.fi
    enabled: false
    note: M-Files has no adapter yet
  - id: eduskunta-taysistunto
    org: eduskunta
    org_name_fi: Eduskunta
    org_kind: parliament
    platform: eduskunta
    base_url: https://avoindata.eduskunta.fi
`;

  it('keeps the counties in file order with their status', () => {
    const rows = parseCountySources(yaml, (p) => p !== 'mfiles');
    assert.deepEqual(
      rows.map((r) => [r.org, r.status, r.url, r.since]),
      [
        ['a', 'collected', 'https://a.cloudnc.fi/fi-FI/Toimielimet/Aluevaltuusto', '2025-06-01'],
        ['b', 'robots', 'https://b.tweb.fi:8443', '2025-06-01'],
        ['c', 'unsupported', 'https://mfiles.c.fi', null],
      ],
    );
  });

  it('reads all 21 counties, council and board, from the repository', () => {
    const rows = loadCountySources(REPO);
    assert.ok(rows);
    assert.equal(rows.length, 42);
    assert.equal(new Set(rows.map((r) => r.org)).size, 21);
    assert.deepEqual([...new Set(rows.map((r) => r.body_fi))].sort(), ['Aluehallitus', 'Aluevaltuusto']);
    assert.ok(readFileSync(`${REPO}pipeline/config/sources.yaml`, 'utf8').includes(rows[0]!.id));
  });

  it('tabulates them on the About page', () => {
    const board = `  - id: a-aluehallitus
    org: a
    org_name_fi: A:n hyvinvointialue
    org_kind: county
    platform: cloudnc
    base_url: https://a.cloudnc.fi/
    body_name_fi: Aluehallitus
    body_name_sv: Välfärdsområdesstyrelsen
    body_path: /fi-FI/Toimielimet/Aluehallitus
`;
    const counties = parseCountySources(yaml.replace('  - id: b-aluevaltuusto', `${board}  - id: b-aluevaltuusto`), (p) => p !== 'mfiles');
    const meetings = new Map([
      [sourceKey('a', 'Aluevaltuusto'), 7],
      [sourceKey('a', 'Aluehallitus'), 23],
    ]);
    const page = renderAbout('fi', { counties, meetings, regions: new Set(['a']) });
    assert.match(page, /<td><a href="\/a\/">A:n hyvinvointialue<\/a><\/td>\n<td>Aluevaltuusto<\/td>/);
    assert.match(page, /<td><a href="\/a\/">A:n hyvinvointialue<\/a><\/td>\n<td>Aluehallitus<\/td>/);
    assert.match(page, /<td class="num" data-sort="23">23<\/td>/);
    assert.match(renderAbout('en', { counties, meetings, regions: new Set(['a']) }), /<td>Regional board<\/td>/);
    assert.match(page, /<a href="https:\/\/b\.tweb\.fi:8443" rel="external">b\.tweb\.fi:8443<\/a>/);
    assert.match(page, /<td class="num" data-sort="7">7<\/td>/);
    assert.match(page, /Sivusto kieltää haun \(robots\.txt\)/);
    assert.match(page, /Järjestelmää ei vielä tueta/);
    assert.match(renderAbout('sv', { counties, meetings: null, regions: new Set() }), /A välfärdsområde/);
  });

  it('builds without the table when the file is missing', () => {
    const page = renderAbout('en', { counties: null, meetings: null, regions: new Set() });
    assert.doesNotMatch(page, /<table/);
    assert.match(page, /About Vahti/);
  });

  it('reserves the about segment', () => {
    assert.ok(RESERVED_SEGMENTS.includes('about'));
  });
});

describe('version', () => {
  it('is read from pyproject.toml and shown in the footer', () => {
    const pyproject = readFileSync(new URL('../../pyproject.toml', import.meta.url), 'utf8');
    assert.equal(VERSION, parseVersion(pyproject));
    assert.match(VERSION, /^\d+\.\d+\.\d+/);
    for (const locale of ['fi', 'sv', 'en'] as const) {
      assert.ok(renderLanding(locale).includes(`<span class="site-version" title="`), locale);
      assert.ok(renderLanding(locale).includes(`>v${VERSION}</span>`), locale);
    }
  });

  it('takes the [project] version, not another table’s', () => {
    const text = '[tool.x]\nversion = "9"\n\n[project]\nname = "a"\nversion = "1.2.3"\n\n[tool.y]\nversion = "8"\n';
    assert.equal(parseVersion(text), '1.2.3');
    assert.throws(() => parseVersion('[tool.x]\nversion = "9"\n'));
  });
});

describe('site address', () => {
  it('is read from [tool.vahti] site in pyproject.toml', () => {
    const pyproject = readFileSync(new URL('../../pyproject.toml', import.meta.url), 'utf8');
    assert.equal(SITE_ORIGIN, parseSite(pyproject));
    assert.equal(SITE_HOST, new URL(SITE_ORIGIN).host);
  });

  it('must be a bare https origin', () => {
    assert.equal(parseSite('[project]\nversion = "1"\n\n[tool.vahti]\nsite = "https://vahti.fi"\n'), 'https://vahti.fi');
    assert.throws(() => parseSite('[project]\nsite = "https://vahti.fi"\n'));
    assert.throws(() => parseSite('[tool.vahti]\nsite = "https://vahti.fi/"\n'));
    assert.throws(() => parseSite('[tool.vahti]\nsite = "http://vahti.fi"\n'));
    assert.throws(() => parseSite('[tool.vahti]\nsite = "https://vahti.fi/fi"\n'));
  });

  it('is not written anywhere else in the site', () => {
    const host = SITE_HOST.replace(/\./g, '\\.');
    for (const dir of ['src', 'scripts']) {
      for (const file of readdirSync(new URL(`../${dir}/`, import.meta.url), { recursive: true, encoding: 'utf8' })) {
        if (!/\.(ts|cjs|js)$/.test(file)) continue;
        const text = readFileSync(new URL(`../${dir}/${file}`, import.meta.url), 'utf8');
        assert.doesNotMatch(text, new RegExp(`https?://${host}`), `${dir}/${file}`);
      }
    }
    const wrangler = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
    assert.doesNotMatch(wrangler, /"routes"\s*:/, 'the custom domain comes from scripts/site.ts --domain');
  });
});
