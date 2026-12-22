// Controle van de schemabibliotheek. Dezelfde regels als de import in de app (src/schemaimport.js en
// src/intervalregels.js, en voor de vering src/veringbibliotheek.js en src/vering.js in Moto Service Check) en dezelfde vergelijkregel als de app (#92). Houd ze gelijk.
// Gebruik: node scripts/controleer.mjs   (geen afhankelijkheden; Node 18+)
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MAX_KM = 500000;
const MAX_MAANDEN = 240;
const MAX_NAAM = 40;
const MAX_ONDERDELEN = 100;
const MAX_BESTAND_BYTES = 1024 * 1024;

const geheel = (x) => typeof x === 'number' && Number.isInteger(x);
/** Vergelijkregel: hoofdletters, zonder accenten, alleen letters en cijfers. */
export const normaliseer = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const naamSleutel = (s) => String(s ?? '').trim().toLocaleLowerCase('nl');

const fouten = [];
const fout = (waar, tekst) => fouten.push(`${waar}: ${tekst}`);

function intervalFout(waarde, max, veld) {
  if (waarde == null) return null;
  if (!geheel(waarde)) return `${veld} moet een geheel getal zijn (of null)`;
  if (waarde < 1) return `${veld} moet minstens 1 zijn`;
  if (waarde > max) return `${veld} is te groot (maximaal ${max})`;
  return null;
}

export function controleerSchema(data, waar) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.formaat !== 'moto-service-schema') {
    return fout(waar, '"formaat" moet "moto-service-schema" zijn');
  }
  if (data.versie !== 1) fout(waar, '"versie" moet 1 zijn');
  if (typeof data.naam !== 'string' || !data.naam.trim()) fout(waar, '"naam" ontbreekt');
  if (typeof data.bron !== 'string' || !data.bron.trim()) fout(waar, '"bron" ontbreekt (handleiding en pagina\'s)');
  if (!Array.isArray(data.onderdelen) || !data.onderdelen.length) return fout(waar, '"onderdelen" ontbreekt of is leeg');
  if (data.onderdelen.length > MAX_ONDERDELEN) fout(waar, `te veel onderdelen (maximaal ${MAX_ONDERDELEN})`);
  const namen = new Set();
  const codes = new Set();
  data.onderdelen.forEach((o, i) => {
    const w = `${waar}, onderdeel ${i + 1}${o?.naam ? ` (${o.naam})` : ''}`;
    if (!o || typeof o !== 'object' || Array.isArray(o)) return fout(w, 'geen geldig onderdeel');
    const naam = typeof o.naam === 'string' ? o.naam.trim() : '';
    if (!naam) return fout(w, 'de naam ontbreekt');
    if (naam.length > MAX_NAAM && !o.code) fout(w, `naam te lang voor een nieuw onderdeel (maximaal ${MAX_NAAM} tekens)`);
    const km = intervalFout(o.intervalKm, MAX_KM, 'intervalKm');
    const mnd = intervalFout(o.intervalMaanden, MAX_MAANDEN, 'intervalMaanden');
    if (km) fout(w, km);
    if (mnd) fout(w, mnd);
    if (!km && !mnd && o.intervalKm == null && o.intervalMaanden == null) fout(w, 'geen interval (intervalKm en/of intervalMaanden)');
    // Optioneel controle-interval naast het vervanginterval (app #108): zelfde regels, beide mogen ontbreken.
    for (const [veld, max] of [['controleKm', MAX_KM], ['controleMaanden', MAX_MAANDEN]]) {
      const f = intervalFout(o[veld], max, veld);
      if (f) fout(w, f);
    }
    if (o.zekerheid != null && !['zeker', 'waarschijnlijk'].includes(o.zekerheid)) fout(w, '"zekerheid" moet "zeker" of "waarschijnlijk" zijn');
    if (o.veiligheidskritisch != null && typeof o.veiligheidskritisch !== 'boolean') fout(w, '"veiligheidskritisch" moet true of false zijn');
    if (o.code != null && (typeof o.code !== 'string' || !o.code.trim())) fout(w, '"code" moet tekst zijn');
    for (const veld of ['actie', 'toelichting', 'bron']) {
      if (o[veld] != null && typeof o[veld] !== 'string') fout(w, `"${veld}" moet tekst zijn`);
    }
    if (typeof o.bron !== 'string' || !o.bron.trim()) fout(w, '"bron" ontbreekt (paginanummer)');
    if (o.dagelijks != null && typeof o.dagelijks !== 'boolean') fout(w, '"dagelijks" moet true of false zijn');
    const sleutel = naamSleutel(naam);
    if (namen.has(sleutel)) fout(w, 'naam komt twee keer voor');
    namen.add(sleutel);
    if (typeof o.code === 'string' && o.code.trim()) {
      if (codes.has(o.code.trim())) fout(w, `code "${o.code}" komt twee keer voor`);
      codes.add(o.code.trim());
    }
  });
}

const SCHROEVEN = ['voor-preload', 'voor-rebound', 'voor-compressie', 'achter-preload', 'achter-rebound', 'achter-compressie'];
const MAX_AANTAL = { kliks: 99, slagen: 30 };
const MAX_TEKST = 300;
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const isObject = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
const uiterste = (x) => x === 'links' || x === 'rechts';
/** Een aantal: hele kliks, of slagen per kwart. */
const aantalGoed = (x, eenheid) => typeof x === 'number' && x >= 0 && x <= MAX_AANTAL[eenheid] && Number.isInteger(eenheid === 'kliks' ? x : x * 4);

function tekstFout(w, veld, x, { max = MAX_TEKST, verplicht = true } = {}) {
  if (x == null && !verplicht) return;
  if (typeof x !== 'string' || !x.trim()) fout(w, `"${veld}" ontbreekt of is geen tekst`);
  else if (x.length > max) fout(w, `"${veld}" is te lang (maximaal ${max} tekens, nu ${x.length})`);
}
function opmerkingenFout(w, x) {
  if (x == null) return;
  if (!Array.isArray(x) || x.length > 10) return fout(w, '"opmerkingen" moet een lijst van hooguit 10 teksten zijn');
  x.forEach((o, i) => tekstFout(w, `opmerkingen ${i + 1}`, o));
}

/** Veringinstellingen (app #227). */
export function controleerVering(data, waar) {
  if (!isObject(data) || data.formaat !== 'moto-service-vering') return fout(waar, '"formaat" moet "moto-service-vering" zijn');
  if (data.versie !== 1) fout(waar, '"versie" moet 1 zijn');
  tekstFout(waar, 'naam', data.naam, { max: 100 });
  tekstFout(waar, 'bron', data.bron);
  if (typeof data.bron === 'string' && !/\bp\. ?\d/.test(data.bron)) fout(waar, '"bron" noemt geen paginanummer (bijvoorbeeld "p. 120-126")');
  opmerkingenFout(waar, data.opmerkingen);
  if (!Array.isArray(data.uitvoeringen) || !data.uitvoeringen.length || data.uitvoeringen.length > 10) return fout(waar, '"uitvoeringen" moet een lijst van 1 tot 10 zijn');
  const ids = new Set();
  data.uitvoeringen.forEach((u, i) => {
    const w = `${waar}, uitvoering ${i + 1}${u?.naam ? ` (${u.naam})` : ''}`;
    if (!isObject(u)) return fout(w, 'geen geldige uitvoering');
    if (typeof u.id !== 'string' || !ID.test(u.id)) fout(w, '"id" moet kleine letters, cijfers en streepjes zijn');
    else if (ids.has(u.id)) fout(w, 'id komt twee keer voor');
    ids.add(u.id);
    tekstFout(w, 'naam', u.naam, { max: 40 });
    opmerkingenFout(w, u.opmerkingen);
    if (!isObject(u.schroeven) || !Object.keys(u.schroeven).length) return fout(w, '"schroeven" ontbreekt of is leeg');
    for (const [code, s] of Object.entries(u.schroeven)) {
      const ws = `${w}, ${code}`;
      if (!SCHROEVEN.includes(code)) { fout(ws, `onbekende stelschroef (kies uit ${SCHROEVEN.join(', ')})`); continue; }
      if (!isObject(s) || typeof s.verstelbaar !== 'boolean') { fout(ws, '"verstelbaar" moet true of false zijn'); continue; }
      tekstFout(ws, 'plek', s.plek, { verplicht: false });
      tekstFout(ws, 'opmerking', s.opmerking, { verplicht: false });
      if (!s.verstelbaar) continue;
      if (!Object.hasOwn(MAX_AANTAL, s.eenheid)) fout(ws, '"eenheid" moet "kliks" of "slagen" zijn');
      if (!uiterste(s.tel)) fout(ws, '"tel" moet "links" of "rechts" zijn');
      if (s.max != null && !(aantalGoed(s.max, s.eenheid) && s.max > 0)) fout(ws, '"max" is ongeldig');
    }
    if (!Array.isArray(u.presets)) return fout(w, '"presets" moet een lijst zijn');
    const namen = new Set();
    u.presets.forEach((p, j) => {
      const wp = `${w}, preset ${j + 1}${p?.naam ? ` (${p.naam})` : ''}`;
      if (!isObject(p)) return fout(wp, 'geen geldige preset');
      tekstFout(wp, 'naam', p.naam, { max: 15 });
      tekstFout(wp, 'opmerking', p.opmerking, { verplicht: false });
      const sleutel = naamSleutel(p.naam);
      if (namen.has(sleutel)) fout(wp, 'naam komt twee keer voor');
      namen.add(sleutel);
      if (!isObject(p.standen) || !Object.keys(p.standen).length) return fout(wp, '"standen" ontbreekt of is leeg');
      for (const [code, stand] of Object.entries(p.standen)) {
        const s = Object.hasOwn(u.schroeven, code) ? u.schroeven[code] : null;
        if (!s?.verstelbaar) fout(wp, `"${code}" is geen verstelbare schroef van deze uitvoering`);
        else if (!uiterste(stand) && !(aantalGoed(stand, s.eenheid) && (s.max == null || stand <= s.max))) fout(wp, `de stand van "${code}" is ongeldig (${JSON.stringify(stand)})`);
      }
    });
  });
}

function leesJson(pad, waar) {
  if (!existsSync(pad)) { fout(waar, 'bestand bestaat niet'); return null; }
  const tekst = readFileSync(pad);
  if (tekst.length > MAX_BESTAND_BYTES) { fout(waar, 'bestand groter dan 1 MB'); return null; }
  try { return JSON.parse(tekst.toString('utf8').replace(/^﻿/, '')); } catch (e) { fout(waar, `geen geldige JSON (${e.message})`); return null; }
}

const index = leesJson(resolve(ROOT, 'index.json'), 'index.json');
if (index) {
  if (index.formaat !== 'moto-service-bibliotheek') fout('index.json', '"formaat" moet "moto-service-bibliotheek" zijn');
  if (index.versie !== 1) fout('index.json', '"versie" moet 1 zijn');
  if (!Array.isArray(index.schemas)) fout('index.json', '"schemas" moet een lijst zijn');
  if (index.veringen != null && !Array.isArray(index.veringen)) fout('index.json', '"veringen" moet een lijst zijn');
  controleerLijst(index.schemas, { soort: 'schema', map: 'schemas', versie: 'schemaVersie', controleer: controleerSchema });
  controleerLijst(index.veringen, { soort: 'vering', map: 'vering', versie: 'veringVersie', controleer: controleerVering });
}

/** Controleert één lijst uit de index (`schemas` of `veringen`) met de bestanden erbij; id's en bouwjaren gelden per lijst. */
function controleerLijst(lijst, { soort, map, versie, controleer }) {
  const ids = new Set();
  const reeksen = [];
  (Array.isArray(lijst) ? lijst : []).forEach((s, i) => {
    const w = `index.json, ${soort} ${i + 1}${s?.id ? ` (${s.id})` : ''}`;
    if (!s || typeof s !== 'object') return fout(w, 'geen geldig item');
    if (typeof s.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s.id)) fout(w, '"id" moet kleine letters, cijfers en streepjes zijn');
    else if (ids.has(s.id)) fout(w, 'id komt twee keer voor');
    ids.add(s.id);
    if (typeof s.naam !== 'string' || !s.naam.trim()) fout(w, '"naam" ontbreekt');
    if (!normaliseer(s.merk)) fout(w, '"merk" ontbreekt');
    if (!Array.isArray(s.typen) || !s.typen.length || s.typen.some((t) => !normaliseer(t))) fout(w, '"typen" moet een lijst met minstens één typenaam zijn');
    if (!geheel(s.bouwjaarVan) || s.bouwjaarVan < 1900) fout(w, '"bouwjaarVan" moet een jaartal zijn');
    if (s.bouwjaarTot !== null && (!geheel(s.bouwjaarTot) || s.bouwjaarTot < s.bouwjaarVan)) fout(w, '"bouwjaarTot" moet een jaartal ≥ bouwjaarVan zijn, of null');
    if (!geheel(s[versie]) || s[versie] < 1) fout(w, `"${versie}" moet een geheel getal ≥ 1 zijn`);
    if (typeof s.bestand !== 'string' || !s.bestand.startsWith(`${map}/`) || !s.bestand.endsWith('.json') || s.bestand.includes('..')) fout(w, `"bestand" moet ${map}/<naam>.json zijn`);
    else {
      const schema = leesJson(resolve(ROOT, s.bestand), s.bestand);
      if (schema) controleer(schema, s.bestand);
    }
    if (Array.isArray(s.typen) && geheel(s.bouwjaarVan)) {
      const tot = s.bouwjaarTot ?? 9999;
      for (const type of new Set(s.typen.map(normaliseer))) {
        for (const r of reeksen) {
          if (r.merk === normaliseer(s.merk) && r.type === type && s.bouwjaarVan <= r.tot && r.van <= tot) {
            fout(w, `bouwjaren overlappen met "${r.id}" voor ${s.merk} ${type}`);
          }
        }
        reeksen.push({ id: s.id, merk: normaliseer(s.merk), type, van: s.bouwjaarVan, tot });
      }
    }
  });
}

if (fouten.length) {
  console.error(`✗ ${fouten.length} fout(en):\n- ${fouten.join('\n- ')}`);
  process.exit(1);
}
console.log(`✓ Bibliotheek in orde (${index?.schemas?.length ?? 0} schema's, ${index?.veringen?.length ?? 0} veringen).`);
