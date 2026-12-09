/**
 * The kit — the only source of UI primitives. Screens import from
 * `@/components/ui` and never hardcode a colour, size or spacing value.
 *
 * One component per file in this folder; everything is re-exported here.
 * Prop contracts are stable: existing props keep their meaning, additions are optional.
 */
export { toneColor, useStatusColors, type StatusTone, type Tone } from "./tone";
export { type PressHaptic } from "./press";

export { Text, type TextProps } from "./text";

export { Screen, type ScreenProps } from "./screen";
export { FooterBar } from "./footer-bar";
export { ListRefreshControl } from "./list-refresh-control";
export { usePullRefresh } from "./use-pull-refresh";

export { Button, type ButtonProps } from "./button";
export { IconButton, type IconButtonProps } from "./icon-button";
export { PressableScale, type PressableScaleProps } from "./pressable-scale";
export { Icon } from "./icon";
export { IconTile } from "./icon-tile";

export { Surface, type SurfaceProps } from "./surface";
export { Divider } from "./divider";
export { Section, type SectionProps } from "./section";
export { RowGroup } from "./row-group";
export { Row, type RowProps } from "./row";
export { SwitchRow, type SwitchRowProps } from "./switch-row";
export { KeyValue, type KeyValueProps } from "./key-value";

export { Chip, type ChipProps } from "./chip";
export { StatusDot, type StatusDotProps } from "./status-dot";
export { FilterChips, type FilterChipOption, type FilterChipsProps } from "./filter-chips";
export { Avatar } from "./avatar";
export { ProgressBar, type ProgressBarProps } from "./progress-bar";

export { Field, type FieldProps } from "./field";
export { Input, type InputHandle, type InputProps } from "./input";
export { SegmentedControl, type SegmentedControlProps } from "./segmented-control";
export { Stepper, type StepperProps } from "./stepper";
export { CopyField, type CopyFieldProps } from "./copy-field";

export { Rise, type RiseProps } from "./rise";
export { Skeleton, type SkeletonProps } from "./skeleton";
export { SkeletonRows, type SkeletonRowsProps } from "./skeleton-rows";
export { EmptyState, type EmptyStateProps } from "./empty-state";
export { ErrorNote, type ErrorNoteProps } from "./error-note";
export { Callout, type CalloutProps } from "./callout";

export { ToastProvider, useToast, type ToastOptions } from "./toast";
export { SheetHeader, type SheetHeaderProps } from "./sheet-header";
