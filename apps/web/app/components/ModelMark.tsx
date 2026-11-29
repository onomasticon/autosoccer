import type { TeamModel } from "@autosoccer/contracts";

export interface ModelMarkProps {
  model: TeamModel | null | undefined;
  /** "icon": the provider mark only (named for assistive tech and on hover); "label": mark and model name. */
  variant?: "icon" | "label";
  size?: number;
  className?: string;
}

/** Which AI model manages a club: the provider's mark and the model's name. Renders nothing without one. */
export function ModelMark({ model, variant = "label", size = 14, className = "" }: ModelMarkProps) {
  if (!model) return null;
  const title = `Managed by ${model.name} (${model.providerName})`;
  return (
    <span className={`inline-flex min-w-0 items-center gap-1.5 ${className}`} title={title} data-testid="model-mark">
      <img
        src={`/model-icons/${model.provider}.svg`}
        alt=""
        width={size}
        height={size}
        className="shrink-0"
        loading="lazy"
        decoding="async"
      />
      {variant === "label" ? <span className="truncate">{model.name}</span> : <span className="sr-only">{title}</span>}
    </span>
  );
}
