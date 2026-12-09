import { SITE_NAME } from '../lib/site';
import { LICENCE_BANDS, bandLabel, formatGbp } from '../lib/licence';
import {
  CODERABBIT_ESSENTIALS_USD,
  ENSEMBLE_CELLS,
  ROW_LABEL,
  VENDORS,
  checkedDates,
  type RowKey,
  type VendorId,
} from '../lib/compare';

// The pieces the Compare pages share (pages/Compare.tsx, pages/CompareVendor.tsx): the table,
// the worked cost example and the list of sources. Every word about another product comes
// from lib/compare.ts; nothing is typed here. Layout: pages/pricing.css (`.lb.pricing`).

/** Ensemble's column first, then one column per product; one row per question. */
export function CompareTable({
  vendors,
  rows,
  label,
}: {
  vendors: readonly VendorId[];
  rows: readonly RowKey[];
  label: string;
}): JSX.Element {
  return (
    <div className="tile rise p-tablewrap">
      <table className="p-table" aria-label={label}>
        <thead>
          <tr>
            <th scope="col" />
            <th scope="col">{SITE_NAME}</th>
            {vendors.map((id) => (
              <th key={id} scope="col">
                {VENDORS[id].name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row}>
              <th scope="row">{ROW_LABEL[row]}</th>
              <td>{ENSEMBLE_CELLS[row]}</td>
              {vendors.map((id) => (
                <td key={id}>{VENDORS[id].cells[row]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "CodeRabbit and Copilot checked on 22 November 2026; Codex on 9 December 2026." */
export function checkedLine(ids: readonly VendorId[]): string {
  const dates = checkedDates(ids);
  if (dates.length === 1) return `Checked on ${dates[0]}.`;
  return (
    dates
      .map((date) => {
        const names = ids.filter((id) => VENDORS[id].checkedOn === date).map((id) => VENDORS[id].name);
        const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
        return `${list} checked on ${date}`;
      })
      .join('; ') + '.'
  );
}

// THE WORKED EXAMPLE: one team size, one year, from the two prices already in the table.
// ⚠ It is arithmetic on checked figures, never a new claim about CodeRabbit: the sum is shown
// so the reader can redo it. The two figures are NOT like for like (Ensemble's leaves out the
// reader's own AI usage), and the page says so beside them. No currency is converted.
const EXAMPLE_PEOPLE = 10;
const EXAMPLE_BAND = LICENCE_BANDS.findIndex((b) => b.upTo >= EXAMPLE_PEOPLE);
const usd = (n: number): string => 'US$' + n.toLocaleString('en-GB');
const CR = CODERABBIT_ESSENTIALS_USD;

export function WorkedExample(): JSX.Element {
  return (
    <section className="section board p-vendor" aria-labelledby="cmp-example">
      <div className="tile rise">
        <h2 id="cmp-example">{EXAMPLE_PEOPLE} developers, for a year</h2>
        <ul className="p-list">
          <li>
            CodeRabbit Essentials: {usd(CR.low * EXAMPLE_PEOPLE * 12)} to {usd(CR.high * EXAMPLE_PEOPLE * 12)} (
            {EXAMPLE_PEOPLE} developers who open pull requests, at {usd(CR.low)} to {usd(CR.high)} a month each, for 12
            months).
          </li>
          <li>
            {SITE_NAME}: {formatGbp(LICENCE_BANDS[EXAMPLE_BAND]!.priceGbp)} plus VAT (the {bandLabel(EXAMPLE_BAND)}{' '}
            licence), plus each person&rsquo;s own AI usage.
          </li>
        </ul>
        <p>
          These two are not like for like. {SITE_NAME}&rsquo;s figure leaves out AI usage, which Anthropic or OpenAI bills
          to each person&rsquo;s own account: add it before you compare. Worked from the prices in the table, checked on{' '}
          {VENDORS.coderabbit.checkedOn}.
        </p>
      </div>
    </section>
  );
}

/** Each product's sources, under its name and the date they were checked. */
export function SourceList({ vendors }: { vendors: readonly VendorId[] }): JSX.Element {
  return (
    <ul className="p-list">
      {vendors.flatMap((id) =>
        VENDORS[id].sources.map((s) => (
          <li key={s.href}>
            <a href={s.href} rel="noreferrer noopener" target="_blank">
              {s.label}
            </a>{' '}
            <span className="muted">(checked {VENDORS[id].checkedOn})</span>
          </li>
        )),
      )}
    </ul>
  );
}
