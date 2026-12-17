/**
 * Zenith UI kit — the only place screens get primitives from.
 * Tokens only (see docs/DESIGN.md); no component here hardcodes a colour.
 * This barrel documents the public kit. App code imports individual files
 * (e.g. ui/button) so development builds do not traverse the entire kit.
 */
export { Button, type ButtonProps, type ButtonSize, type ButtonVariant } from "./button";
export { Callout, type CalloutLive, type CalloutProps, type CalloutTone } from "./callout";
export { Card, type CardProps } from "./card";
export { Checkbox, type CheckboxProps } from "./checkbox";
export { Chip, type ChipProps, type ChipTone } from "./chip";
export { CodeBlock, type CodeBlockProps } from "./code-block";
export { CopyButton, type CopyButtonProps } from "./copy-button";
export { CostDelta, type CostDeltaProps } from "./cost-delta";
export { Dialog, type DialogProps } from "./dialog";
export { Drawer, type DrawerProps } from "./drawer";
export { EmptyState, type EmptyStateProps } from "./empty-state";
export { Field, useFieldProps, type FieldProps } from "./field";
export { Input, type InputProps } from "./input";
export { Kbd } from "./kbd";
export { LogViewer, type LogLine, type LogViewerProps } from "./log-viewer";
export { Meter, type MeterProps, type MeterTone } from "./meter";
export { PhaseTimeline, type PhaseTimelineProps } from "./phase-timeline";
export {
  MenuItem,
  MenuNote,
  Popover,
  type MenuItemProps,
  type PopoverProps,
} from "./popover";
export { RiskBadge, type RiskBadgeProps, type RiskLevel } from "./risk-badge";
export {
  SegmentedControl,
  type SegmentedControlProps,
  type SegmentedOption,
} from "./segmented-control";
export { Select, type SelectOption, type SelectProps } from "./select";
export { Skeleton, type SkeletonProps } from "./skeleton";
export { Sparkline, type SparklineProps } from "./sparkline";
export { StatusDot, type DotStatus, type StatusDotProps } from "./status-dot";
export { Switch, type SwitchProps } from "./switch";
export {
  Table,
  type SortDirection,
  type SortState,
  type TableColumn,
  type TableProps,
} from "./table";
export { Tabs, type TabItem, type TabsProps } from "./tabs";
export { Textarea, type TextareaProps } from "./textarea";
export { ThemeMenuItems, ThemeToggle, type Theme } from "./theme-toggle";
export { TimeAgo, type TimeAgoProps } from "./time-ago";
export {
  ToastProvider,
  Toaster,
  useToasts,
  type ToastApi,
  type ToastInput,
  type ToastKind,
  type ToastProviderProps,
  type ToastRecord,
} from "./toast";
export { Tooltip, type TooltipProps } from "./tooltip";

/* Redesign primitives (PLAN §4.2) */
export { AddressField, type AddressFieldProps } from "./address-field";
export { Avatar, initials, type AvatarProps, type AvatarSize } from "./avatar";
export {
  ChoiceCard,
  ChoiceGroup,
  type ChoiceCardProps,
  type ChoiceGroupProps,
  type ChoiceIndicator,
  type ChoiceLayout,
} from "./choice-card";
export { ChoiceList, ChoiceListItem, type ChoiceListItemProps, type ChoiceListProps } from "./choice-list";
export { CoachMark, placeCoach, type CoachAction, type CoachMarkProps, type CoachPlacement } from "./coach-mark";
export { EmptyHero, type EmptyHeroLink, type EmptyHeroProps } from "./empty-hero";
export { EstimateBlock, type EstimateBlockProps, type EstimateChangeTone } from "./estimate-block";
export { IconTile, type IconTileProps, type IconTileSize, type IconTileTone } from "./icon-tile";
export {
  KeyValueList,
  KeyValueRow,
  type KeyValueListProps,
  type KeyValueRowProps,
  type KeyValueVariant,
} from "./key-value";
export { ListRow, type ListRowProps } from "./list-row";
export {
  Panel,
  PanelBody,
  PanelFooter,
  PanelHeader,
  PanelSection,
  type PanelBodyProps,
  type PanelFooterProps,
  type PanelHeaderProps,
  type PanelHeaderVariant,
  type PanelProps,
  type PanelSectionProps,
} from "./panel";
export { SearchField, type SearchFieldProps } from "./search-field";
export { SectionHeader, type SectionHeaderProps } from "./section-header";
export { StackBar, stackShares, type StackBarProps, type StackBarSegment, type StackBarTone } from "./stack-bar";
export { StatTile, StatTileGroup, type StatTileGroupProps, type StatTileProps } from "./stat-tile";
export { StatusBadge, type StatusBadgeProps, type StatusBadgeTone, type StatusBadgeVariant } from "./status-badge";
export {
  ProgressChecklist,
  Step,
  StepList,
  segmentFill,
  type StepListProps,
  type StepListVariant,
  type StepProps,
  type StepState,
} from "./step-list";
export { Stepper, clampStep, type StepperProps } from "./stepper";
export {
  TimeSeriesChart,
  type TimeSeriesChartProps,
  type TimeSeriesMarker,
  type TimeSeriesRegionLabel,
  type TimeSeriesThreshold,
  type TimeSeriesWindow,
} from "./time-series-chart";
export {
  areaPath,
  chartScale,
  describeSeries,
  extent,
  linePath,
  linearScale,
  niceStep,
  niceTicks,
  type ChartScale,
  type Domain,
  type TimePoint,
} from "./time-series-scale";
export { ToggleRow, type ToggleRowProps } from "./toggle-row";
