import type { Label } from "@loro/contracts/index";
export function LabelChip({ label }: { label: Label }) {
  return (
    <span className={"label-chip " + label.color} dir="auto">
      <i />
      {label.name}
    </span>
  );
}
