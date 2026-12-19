import {
  BODIES,
  BODY_KEYS,
  type Body,
  type BodyKey,
  type CharacterRecord,
  COLLARS,
  createRecord,
  DATA,
  generator,
  KITS,
  type KitChoice,
  type KitPreset,
  kitName,
  kitPreset,
  PATTERNS,
  type Properties,
  parseRecord,
  presetControls,
  ROLES,
  type Role,
  type Row,
  resolveRow,
  type SquadRow,
  toHandoffRecord,
} from "@autosoccer/characters";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { download, exportGlb } from "./export.ts";
import { type Framing, Viewer } from "./viewer.ts";

const TEAM_KITS: Record<string, [number, number, number]> = { harbour: [0, 1, 2], grove: [3, 4, 5], summit: [6, 7, 8] };
const kitsFor = (seed: string) => TEAM_KITS[seed.split("/")[0]!.toLowerCase()] ?? TEAM_KITS.harbour!;
const randomId = () => `random/${crypto.randomUUID().slice(0, 8)}`;
const pickBody = (): Body => (Math.random() < 0.5 ? "male" : "female");
const srgb = (lin: number[]) =>
  `rgb(${lin.map((c) => Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055))).join(",")})`;

/** The role's kit from the same club: switching to or from goalkeeper swaps between outfield and keeper kits. */
function kitForRole(kit: KitChoice, role: Role): KitChoice {
  const keeper = role === "GK";
  if (kitPreset(kit)[2] === (keeper ? "Goalkeeper" : "Outfield")) return kit;
  if ("preset" in kit) {
    const club = Math.floor(kit.preset / 3) * 3;
    return { preset: keeper ? club + 2 : club };
  }
  return {
    ...kit,
    custom: [...kit.custom.slice(0, 2), keeper ? "Goalkeeper" : "Outfield", ...kit.custom.slice(3)] as KitPreset,
  };
}

export function App() {
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer | null>(null);
  const [rec, setRec] = useState<CharacterRecord>(() => createRecord("academy/101", "male", "MID"));
  const [compare, setCompare] = useState<CharacterRecord | null>(null);
  const [status, setStatus] = useState("Loading…");
  const [squadSeed, setSquadSeed] = useState("harbour");
  const [squadBody, setSquadBody] = useState<Body>("male");
  const [squad, setSquad] = useState<SquadRow[]>([]);
  const [idDraft, setIdDraft] = useState(rec.identity.playerId);

  const row: Row = useMemo(() => resolveRow(rec), [rec]);

  useEffect(() => {
    if (!host.current) return;
    const v = new Viewer(host.current);
    viewer.current = v;
    return () => v.dispose();
  }, []);
  useEffect(() => {
    const v = viewer.current;
    if (!v) return;
    v.show(0, rec)
      .then(() => setStatus(""))
      .catch((e: Error) => setStatus(e.message));
  }, [rec]);
  useEffect(() => {
    viewer.current?.show(1, compare).catch((e: Error) => setStatus(e.message));
  }, [compare]);

  const edit = useCallback((fn: (r: CharacterRecord) => void) => {
    setRec((r) => {
      const next = structuredClone(r);
      fn(next);
      return next;
    });
  }, []);
  const setProp = (key: keyof Properties, value: number) =>
    edit((r) => {
      r.overrides.properties = { ...r.overrides.properties, [key]: value };
      if ((BODY_KEYS as readonly string[]).includes(key)) delete r.overrides.bodyPreset;
    });

  const newPlayer = (playerId: string, body: Body, role: Role = rec.assignment.role) => {
    const kit = kitForRole(rec.assignment.kit, role);
    const next = createRecord(playerId, body, role, { kit, club: rec.assignment.club });
    next.assignment.number = rec.assignment.number;
    setIdDraft(playerId);
    setRec(next);
  };

  const { config, controls } = DATA[rec.identity.body];
  const props = row.properties;
  const featureIndex = config.options.features.indexOf(row.features);
  const controlValues = rec.overrides.controls ?? presetControls(rec.identity.body, Math.max(0, featureIndex));
  const expressionId =
    rec.assignment.expression?.id ?? controls.expressions.find((e) => e.label === row.expression)?.id ?? "neutral";
  const preset = kitPreset(rec.assignment.kit);

  const loadFile = async (file: File) => {
    try {
      const next = parseRecord(JSON.parse(await file.text()));
      setIdDraft(next.identity.playerId);
      setRec(next);
      setStatus(`Loaded ${file.name}`);
    } catch (e) {
      setStatus(`Could not load ${file.name}: ${(e as Error).message}`);
    }
  };

  return (
    <div className="studio">
      <section className="stage">
        <div className="viewport" ref={host} data-testid="viewport" />
        <div className="toolbar">
          {(["full", "back", "face"] as Framing[]).map((f) => (
            <button key={f} type="button" onClick={() => viewer.current?.frame(f)}>
              {{ full: "Full body", back: "Back", face: "Face" }[f]}
            </button>
          ))}
          <button type="button" onClick={() => viewer.current?.frame("full")}>
            Reset view
          </button>
          <button
            type="button"
            onClick={() =>
              setCompare((c) => (c ? null : createRecord(randomId(), pickBody(), "MID", { kit: { preset: 4 } })))
            }
          >
            {compare ? "Hide second player" : "Show second player"}
          </button>
          {compare && (
            <button
              type="button"
              onClick={() => setCompare(createRecord(randomId(), compare.identity.body, "MID", { kit: { preset: 4 } }))}
            >
              Reroll second
            </button>
          )}
        </div>
        <dl className="labels" data-testid="labels">
          <Label k="Player" v={`${rec.identity.playerId} · ${rec.identity.body} · ${row.role}`} />
          <Label k="Build" v={row.bodyPreset} />
          <Label k="Face" v={`${row.shape} · ${row.features}`} />
          <Label k="Hair" v={`${row.hairStyle} · ${row.hairColour}`} />
          <Label k="Facial hair" v={row.facialHair} />
          <Label
            k="Expression"
            v={row.intensity ? `${row.expression} ${Math.round(row.intensity * 100)}%` : row.expression}
          />
          <Label k="Kit" v={`${kitName(rec.assignment.kit)} · #${rec.assignment.number}`} />
        </dl>
        {status && <p className="status">{status}</p>}
      </section>

      <aside className="panel">
        <Group title="Player">
          <div className="row">
            {BODIES.map((b) => (
              <button
                key={b}
                type="button"
                className={b === rec.identity.body ? "on" : ""}
                onClick={() => newPlayer(rec.identity.playerId, b)}
              >
                {b === "male" ? "Male" : "Female"}
              </button>
            ))}
          </div>
          <label>
            Player ID
            <span className="row">
              <input
                value={idDraft}
                onChange={(e) => setIdDraft(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && idDraft && newPlayer(idDraft, rec.identity.body)}
              />
              <button type="button" disabled={!idDraft} onClick={() => newPlayer(idDraft, rec.identity.body)}>
                Generate
              </button>
            </span>
          </label>
          <Select
            label="Role"
            value={rec.assignment.role}
            options={ROLES.map((r) => [r, r])}
            onChange={(role) =>
              edit((r) => {
                r.assignment.role = role as Role;
                r.assignment.kit = kitForRole(r.assignment.kit, role as Role);
              })
            }
          />
          <p className="hint">
            Role changes the lineup and kit only: the build was generated for {rec.identity.generatedRole} and stays.
          </p>
          <div className="row">
            <button type="button" onClick={() => newPlayer(randomId(), pickBody())}>
              Random player
            </button>
            <button
              type="button"
              onClick={() =>
                edit((r) => {
                  r.overrides = {};
                  delete r.assignment.expression;
                })
              }
            >
              Reset edits
            </button>
          </div>
        </Group>

        <Group title="Build">
          <Select
            label="Preset"
            value={row.bodyPreset}
            options={[
              ...(row.bodyPreset === "Custom" ? [["Custom", "Custom"] as [string, string]] : []),
              ...config.options.build.map((b) => [b, b] as [string, string]),
            ]}
            onChange={(name) =>
              edit((r) => {
                const p = controls.bodyPresets[name];
                if (!p) return;
                r.overrides.properties = { ...r.overrides.properties, ...p.properties };
                r.overrides.bodyPreset = name;
              })
            }
          />
          {BODY_KEYS.map((k: BodyKey) => (
            <Slider key={k} label={k} value={props[k]} onChange={(v) => setProp(k, v)} />
          ))}
        </Group>

        <Group title="Face">
          <Select
            label="Face shape"
            value={String(config.options.shape.indexOf(row.shape))}
            options={config.options.shape.map((s, i) => [String(i), s])}
            onChange={(i) =>
              edit((r) => {
                r.overrides.shape = Number(i);
              })
            }
          />
          <Select
            label="Features"
            value={rec.overrides.controls ? "custom" : String(featureIndex)}
            options={[
              ...(rec.overrides.controls ? [["custom", "Custom"] as [string, string]] : []),
              ...config.options.features.map((s, i) => [String(i), s] as [string, string]),
            ]}
            onChange={(i) =>
              edit((r) => {
                delete r.overrides.controls;
                r.overrides.features = Number(i);
              })
            }
          />
          <details>
            <summary>Feature sliders</summary>
            {controls.facialControls.map((c) => (
              <Slider
                key={c.id}
                label={c.label}
                hint={`${c.negativeLabel} / ${c.positiveLabel}`}
                value={controlValues[c.id] ?? 0}
                onChange={(v) =>
                  edit((r) => {
                    r.overrides.controls = { ...controlValues, [c.id]: v };
                  })
                }
              />
            ))}
          </details>
          <Select
            label="Expression"
            value={expressionId}
            options={controls.expressions.map((e) => [e.id, e.label])}
            onChange={(id) =>
              edit((r) => {
                r.assignment.expression = { id, intensity: id === "neutral" ? 0 : Math.max(row.intensity, 0.6) };
              })
            }
          />
          <Slider
            label="Intensity"
            min={0}
            value={row.intensity}
            disabled={expressionId === "neutral"}
            onChange={(v) =>
              edit((r) => {
                r.assignment.expression = { id: expressionId, intensity: v };
              })
            }
          />
        </Group>

        <Group title="Skin and hair">
          <Swatches
            label="Skin tone"
            value={props["Skin tone"]}
            options={controls.skinTones.map((s) => [s.index, s.srgb, `${s.index} · ${s.undertone}`])}
            onChange={(v) => setProp("Skin tone", v)}
          />
          <Select
            label="Hair style"
            value={String(props["Hair style"])}
            options={config.options.style.map((s, i) => [String(i), s])}
            onChange={(v) => setProp("Hair style", Number(v))}
          />
          <Swatches
            label="Hair colour"
            value={props["Hair colour"]}
            options={controls.hairColours.map((h) => [h.index, h.srgb, h.label])}
            onChange={(v) => setProp("Hair colour", v)}
          />
          <Swatches
            label="Brows"
            value={props["Brow colour"]}
            options={[
              [0, "", "Follow hair"],
              ...controls.hairColours.map((h) => [h.index, h.browSrgb, h.label] as [number, string, string]),
            ]}
            onChange={(v) => setProp("Brow colour", v)}
          />
          <Select
            label="Facial hair"
            value={String(props["Facial hair"])}
            options={config.options.beard.map((s, i) => [String(i), s])}
            onChange={(v) => setProp("Facial hair", Number(v))}
          />
          <Swatches
            label="Beard colour"
            value={props["Beard colour"]}
            options={[
              [0, "", "Follow brows"],
              ...controls.hairColours.map((h) => [h.index, srgb(h.AS_Hair), h.label] as [number, string, string]),
            ]}
            onChange={(v) => setProp("Beard colour", v)}
          />
        </Group>

        <Group title="Kit">
          <Select
            label="Uniform"
            value={"preset" in rec.assignment.kit ? String(rec.assignment.kit.preset) : "custom"}
            options={[...KITS.map(([name], i) => [String(i), name] as [string, string]), ["custom", "Custom…"]]}
            onChange={(v) =>
              edit((r) => {
                if (v === "custom")
                  r.assignment.kit = { custom: [...kitPreset(r.assignment.kit)] as KitPreset, name: "Custom kit" };
                else {
                  r.assignment.kit = { preset: Number(v) };
                  r.assignment.number = KITS[Number(v)]![1][3];
                  const keeper = KITS[Number(v)]![1][2] === "Goalkeeper";
                  if (keeper !== (r.assignment.role === "GK"))
                    r.assignment.role = keeper
                      ? "GK"
                      : r.identity.generatedRole === "GK"
                        ? "MID"
                        : r.identity.generatedRole;
                }
              })
            }
          />
          <label>
            Shirt number
            <input
              type="number"
              min={0}
              max={99}
              value={rec.assignment.number}
              onChange={(e) => {
                const n = Math.max(0, Math.min(99, Math.trunc(Number(e.target.value) || 0)));
                edit((r) => {
                  r.assignment.number = n;
                });
              }}
            />
          </label>
          <label>
            Club
            <input
              value={rec.assignment.club ?? ""}
              onChange={(e) =>
                edit((r) => {
                  r.assignment.club = e.target.value || undefined;
                })
              }
            />
          </label>
          {"custom" in rec.assignment.kit && (
            <CustomKit
              preset={preset}
              onChange={(p) =>
                edit((r) => {
                  if ("custom" in r.assignment.kit) r.assignment.kit.custom = p;
                })
              }
            />
          )}
        </Group>

        <Group title="Save and export">
          <div className="row">
            <button
              type="button"
              onClick={() => download(`${slug(rec)}.json`, JSON.stringify(rec, null, 2), "application/json")}
            >
              Save JSON
            </button>
            <label className="button">
              Load JSON
              <input
                type="file"
                accept="application/json,.json"
                hidden
                onChange={(e) => e.target.files?.[0] && loadFile(e.target.files[0])}
              />
            </label>
          </div>
          <div className="row">
            <button
              type="button"
              onClick={async () => {
                setStatus("Exporting GLB…");
                try {
                  download(`${slug(rec)}.glb`, await exportGlb(rec), "model/gltf-binary");
                  setStatus("");
                } catch (e) {
                  setStatus((e as Error).message);
                }
              }}
            >
              Export GLB
            </button>
            <button
              type="button"
              onClick={() =>
                download(`${slug(rec)}.row.json`, JSON.stringify(toHandoffRecord(rec), null, 2), "application/json")
              }
            >
              Export row (CLI format)
            </button>
          </div>
        </Group>

        <Group title="Squad">
          <div className="row">
            <input value={squadSeed} onChange={(e) => setSquadSeed(e.target.value)} aria-label="Squad seed" />
            <select value={squadBody} onChange={(e) => setSquadBody(e.target.value as Body)} aria-label="Squad body">
              {BODIES.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
            <button type="button" onClick={() => setSquad(generator(squadBody).squad(squadSeed || "squad"))}>
              Generate 23
            </button>
          </div>
          <p className="hint">Rows only: a player's model is built when you open it.</p>
          <ol className="squad">
            {squad.map((p) => (
              <li key={p.seed}>
                <button
                  type="button"
                  onClick={() => {
                    const [home, , keeper] = kitsFor(squadSeed);
                    const kit = { preset: p.role === "GK" ? keeper : home };
                    const next = createRecord(p.seed, squadBody, p.role, { kit, club: squadSeed });
                    next.assignment.number = p.slot;
                    setIdDraft(p.seed);
                    setRec(next);
                  }}
                >
                  <b>{p.slot}</b> {p.role} · {p.bodyPreset} · {p.hairStyle} · {p.facialHair}
                </button>
              </li>
            ))}
          </ol>
        </Group>

        <details className="json">
          <summary>Record JSON</summary>
          <pre data-testid="record-json">{JSON.stringify(rec, null, 2)}</pre>
        </details>
      </aside>
    </div>
  );
}

const slug = (r: CharacterRecord) => `${r.identity.body}-${r.identity.playerId.replace(/[^A-Za-z0-9_-]+/g, "_")}`;

function Label({ k, v }: { k: string; v: string }) {
  return (
    <>
      <dt>{k}</dt>
      <dd>{v}</dd>
    </>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset>
      <legend>{title}</legend>
      {children}
    </fieldset>
  );
}

function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (v: string) => void;
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

function Slider(props: {
  label: string;
  hint?: string;
  value: number;
  min?: number;
  disabled?: boolean;
  onChange: (v: number) => void;
}) {
  const { label, hint, value, min = -1, disabled, onChange } = props;
  return (
    <label className="slider" title={hint}>
      <span>
        {label} <output>{value.toFixed(2)}</output>
      </span>
      <input
        type="range"
        min={min}
        max={1}
        step={0.01}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

function Swatches({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: number;
  options: [number, string, string][];
  onChange: (v: number) => void;
}) {
  return (
    <div className="swatches" role="radiogroup" aria-label={label}>
      <span>{label}</span>
      <div>
        {options.map(([v, colour, name]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={v === value}
            title={name}
            className={v === value ? "on" : ""}
            style={colour ? { background: colour } : undefined}
            onClick={() => onChange(v)}
          >
            {colour ? "" : "↺"}
          </button>
        ))}
      </div>
    </div>
  );
}

const KIT_COLOURS = ["Primary", "Secondary", "Trim", "Shorts", "Socks", "Number"];

function CustomKit({ preset, onChange }: { preset: KitPreset; onChange: (p: KitPreset) => void }) {
  const set = (i: number, v: string | number) => {
    const p = [...preset] as KitPreset;
    (p as unknown[])[i] = v;
    onChange(p);
  };
  return (
    <div className="custom-kit">
      <Select label="Pattern" value={preset[0]} options={PATTERNS.map((p) => [p, p])} onChange={(v) => set(0, v)} />
      <Select label="Collar" value={preset[1]} options={COLLARS.map((c) => [c, c])} onChange={(v) => set(1, v)} />
      <div className="colours">
        {KIT_COLOURS.map((name, i) => (
          <label key={name}>
            {name}
            <input
              type="color"
              value={`#${preset[4 + i]}`}
              onChange={(e) => set(4 + i, e.target.value.slice(1).toUpperCase())}
            />
          </label>
        ))}
      </div>
      <p className="hint">
        The recipe is saved with the record, so the atlas can be repainted exactly. Keeper gloves take the trim.
      </p>
    </div>
  );
}
