/**
 * The brand engine's playground (#109): change any part of a brand/2 spec and see the crest, its
 * small marks on light and dark pages, the kits and the validation feedback, then copy the spec.
 * A design tool: no data loading, no model calls, not linked from the site's navigation.
 */
import {
  BORDERS,
  type BrandSpec2,
  COMPOSITIONS,
  collisions,
  FIELD_PATTERNS,
  KIT_PATTERNS_2,
  MOTIFS,
  renderCrest,
  renderKit,
  SAMPLE_CLUBS,
  SILHOUETTES,
  TYPE_STYLES,
  validateBrand,
} from "@autosoccer/brand";
import { useMemo, useState } from "react";
import { SectionHeader } from "../components/SectionHeader";
import { seo } from "../lib/seo";
import type { Route } from "./+types/brand-lab";

export const meta: Route.MetaFunction = () => [
  ...seo("Brand lab", "The league's crest and kit playground."),
  { name: "robots", content: "noindex" },
];

/** Inline an SVG string from the brand renderer (generated markup; spec text never reaches it raw). */
function Svg({ svg, width, label }: { svg: string; width: number; label?: string }) {
  return (
    <span
      className="inline-block align-bottom [&>svg]:h-auto [&>svg]:w-full"
      style={{ width }}
      title={label}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: renderer output, sanitised by construction
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

const field = "block w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm";
const label = "block text-xs font-semibold uppercase tracking-wider text-muted-text";

function Select<T extends string>({
  name,
  value,
  options,
  onChange,
}: {
  name: string;
  value: T;
  options: readonly T[];
  onChange: (v: T) => void;
}) {
  return (
    <label className="space-y-1">
      <span className={label}>{name}</span>
      <select className={field} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </label>
  );
}

function Colour({ name, value, onChange }: { name: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="space-y-1">
      <span className={label}>{name}</span>
      <span className="flex gap-2">
        <input
          type="color"
          aria-label={`${name} picker`}
          className="h-9 w-10 rounded border border-line"
          value={value}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
        />
        <input
          className={field}
          value={value}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          aria-label={name}
        />
      </span>
    </label>
  );
}

export default function BrandLab() {
  const [spec, setSpec] = useState<BrandSpec2>(SAMPLE_CLUBS[0]!);
  const [json, setJson] = useState<string | null>(null);
  const result = useMemo(() => validateBrand(spec), [spec]);
  const clashes = useMemo(
    () =>
      result.brand
        ? collisions(
            result.brand,
            SAMPLE_CLUBS.filter((c) => c.name !== spec.name).map((brand) => ({ name: brand.name, brand })),
          )
        : [],
    [result.brand, spec.name],
  );
  const b = result.brand;
  const set = (patch: Partial<BrandSpec2>) => setSpec((s) => ({ ...s, ...patch }));
  const crest = (patch: Partial<BrandSpec2["crest"]>) => setSpec((s) => ({ ...s, crest: { ...s.crest, ...patch } }));
  const colors = (patch: Partial<BrandSpec2["colors"]>) =>
    setSpec((s) => ({ ...s, colors: { ...s.colors, ...patch } }));
  const kit = (which: "home" | "away", patch: Partial<BrandSpec2["kits"]["home"]>) =>
    setSpec((s) => ({ ...s, kits: { ...s.kits, [which]: { ...s.kits[which], ...patch } } }));
  const findings = [...result.findings, ...clashes];

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <SectionHeader as="h1" banner eyebrow="Design tool · not linked from the site" title="Brand lab" />
      <div className="grid gap-8 lg:grid-cols-12">
        <form className="space-y-5 lg:col-span-5" onSubmit={(e) => e.preventDefault()} aria-label="Brand settings">
          <fieldset className="grid grid-cols-2 gap-3">
            <legend className="mb-2 font-semi font-bold">Identity</legend>
            <label className="col-span-2 space-y-1">
              <span className={label}>Club name</span>
              <input className={field} value={spec.name} onChange={(e) => set({ name: e.target.value })} />
            </label>
            <label className="space-y-1">
              <span className={label}>Initials</span>
              <input
                className={field}
                value={spec.initials}
                onChange={(e) => set({ initials: e.target.value.toUpperCase() })}
              />
            </label>
            <label className="space-y-1">
              <span className={label}>Wordmark</span>
              <input
                className={field}
                value={spec.wordmark ?? ""}
                onChange={(e) => set({ wordmark: e.target.value ? e.target.value.toUpperCase() : undefined })}
              />
            </label>
          </fieldset>
          <fieldset className="grid grid-cols-2 gap-3">
            <legend className="mb-2 font-semi font-bold">Crest</legend>
            <Select
              name="Silhouette"
              value={spec.crest.silhouette}
              options={SILHOUETTES}
              onChange={(v) => crest({ silhouette: v })}
            />
            <Select
              name="Composition"
              value={spec.crest.composition}
              options={COMPOSITIONS}
              onChange={(v) => crest({ composition: v })}
            />
            <label className="space-y-1">
              <span className={label}>Motif</span>
              <select
                className={field}
                value={spec.crest.motif ?? ""}
                onChange={(e) => crest({ motif: e.target.value || null })}
              >
                <option value="">Lettering only</option>
                {MOTIFS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.category})
                  </option>
                ))}
              </select>
            </label>
            <Select
              name="Pattern"
              value={spec.crest.pattern}
              options={FIELD_PATTERNS}
              onChange={(v) => crest({ pattern: v })}
            />
            <Select name="Border" value={spec.crest.border} options={BORDERS} onChange={(v) => crest({ border: v })} />
            <Select
              name="Lettering"
              value={spec.crest.type}
              options={TYPE_STYLES}
              onChange={(v) => crest({ type: v })}
            />
          </fieldset>
          <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <legend className="mb-2 font-semi font-bold">Colours</legend>
            <Colour name="Primary" value={spec.colors.primary} onChange={(v) => colors({ primary: v })} />
            <Colour name="Secondary" value={spec.colors.secondary} onChange={(v) => colors({ secondary: v })} />
            <Colour name="Accent" value={spec.colors.accent ?? "#FFCB45"} onChange={(v) => colors({ accent: v })} />
          </fieldset>
          {(["home", "away"] as const).map((w) => (
            <fieldset key={w} className="grid grid-cols-2 gap-3">
              <legend className="mb-2 font-semi font-bold">{w === "home" ? "Home kit" : "Away kit"}</legend>
              <Select
                name="Pattern"
                value={spec.kits[w].pattern}
                options={KIT_PATTERNS_2}
                onChange={(v) => kit(w, { pattern: v })}
              />
              <Colour name="Shirt" value={spec.kits[w].shirt} onChange={(v) => kit(w, { shirt: v })} />
              <Colour name="Trim" value={spec.kits[w].trim} onChange={(v) => kit(w, { trim: v })} />
              <Colour name="Shorts" value={spec.kits[w].shorts} onChange={(v) => kit(w, { shorts: v })} />
              <Colour name="Socks" value={spec.kits[w].socks} onChange={(v) => kit(w, { socks: v })} />
            </fieldset>
          ))}
        </form>

        <div className="space-y-6 lg:col-span-7">
          <section aria-labelledby="preview" className="card-surface space-y-5 p-5">
            <h2 id="preview" className="font-semi text-lg font-bold">
              Preview
            </h2>
            {b ? (
              <>
                <div className="flex flex-wrap items-end gap-6">
                  <Svg svg={renderCrest(b)} width={200} />
                  <Svg svg={renderKit(b.kits.home, "home kit", b)} width={110} label="Home kit" />
                  <Svg svg={renderKit(b.kits.away, "away kit", b)} width={110} label="Away kit" />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  {(["light", "dark"] as const).map((theme) => (
                    <div
                      key={theme}
                      className={`flex items-end gap-3 rounded-lg p-3 ${theme === "dark" ? "bg-[#14142B]" : "bg-canvas"}`}
                    >
                      {[16, 24, 32].map((s) => (
                        <Svg key={s} svg={renderCrest(b, { variant: "mark", theme })} width={s} />
                      ))}
                      <Svg svg={renderCrest(b, { theme })} width={48} />
                      <Svg
                        svg={renderCrest(b, { variant: "mono", mono: theme === "dark" ? "#FFFFFF" : "#20203B" })}
                        width={48}
                      />
                      <Svg svg={renderCrest(b, { variant: "avatar" })} width={40} />
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="text-sm text-muted-text">Fix the errors below to see the crest.</p>
            )}
          </section>
          <section aria-labelledby="checks" className="card-surface p-5" data-testid="brand-findings">
            <h2 id="checks" className="font-semi text-lg font-bold">
              Checks
            </h2>
            {findings.length ? (
              <ul className="mt-2 space-y-1 text-sm">
                {findings.map((f) => (
                  <li key={`${f.code}:${f.message}`}>
                    <span
                      className={`mr-2 rounded px-1.5 py-0.5 text-xs font-bold ${f.level === "error" ? "bg-coral text-ink" : "bg-yellow text-ink"}`}
                    >
                      {f.level === "error" ? "Error" : "Warning"}
                    </span>
                    {f.message}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm">
                No problems: this brand passes every check, including against the 20 gallery clubs.
              </p>
            )}
          </section>
          <section aria-labelledby="spec" className="card-surface space-y-2 p-5">
            <h2 id="spec" className="font-semi text-lg font-bold">
              Spec
            </h2>
            <textarea
              aria-label="Brand spec as JSON"
              className={`${field} h-40 font-mono text-xs`}
              value={json ?? JSON.stringify(spec, null, 2)}
              onChange={(e) => {
                setJson(e.target.value);
                try {
                  setSpec(JSON.parse(e.target.value));
                } catch {
                  /* keep editing until it parses */
                }
              }}
              onBlur={() => setJson(null)}
            />
            <button
              type="button"
              className="rounded-lg bg-coral px-3 py-1.5 text-sm font-bold text-ink"
              onClick={() => navigator.clipboard?.writeText(JSON.stringify(spec, null, 2))}
            >
              Copy spec
            </button>
          </section>
        </div>
      </div>

      <section aria-labelledby="gallery">
        <SectionHeader id="gallery" title="Gallery" meta="Twenty fictional test clubs; select one to edit it" />
        <ul className="grid grid-cols-3 gap-4 sm:grid-cols-5 lg:grid-cols-10">
          {SAMPLE_CLUBS.map((c) => (
            <li key={c.name}>
              <button
                type="button"
                className="w-full rounded-lg p-2 text-center text-xs hover:bg-lavender"
                onClick={() => setSpec(c)}
                aria-label={`Edit ${c.name}`}
              >
                <Svg svg={renderCrest(c)} width={72} />
                <span className="mt-1 block">{c.name}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
