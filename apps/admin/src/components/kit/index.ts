/**
 * Kit de telas dos módulos. Componha as páginas com estas peças para o produto ter cara única.
 * Demonstração com dados locais em /kit (só em desenvolvimento).
 */
export { PageShell, type PageShellProps } from "./PageShell";
export { DataTable, type DataTableColumn, type DataTableProps } from "./DataTable";
export {
  FilterBar,
  PeriodFilter,
  type FilterBarProps,
  type FilterOption,
  type FilterSelectConfig,
  type PeriodFilterProps,
} from "./FilterBar";
export {
  usePagedQuery,
  PAGE_LIMIT_OPTIONS,
  type Paged,
  type PagedParams,
  type PagedQueryResult,
  type SortOrder,
  type SortState,
  type UsePagedQueryOptions,
} from "./use-paged-query";
export { EntityTabs, type EntityTab, type EntityTabsProps } from "./EntityTabs";
export { SideSheetForm, type SideSheetFormProps } from "./SideSheetForm";
export { FormRow, type FormRowProps } from "./FormRow";
export { StatGrid, type StatGridProps, type StatItem } from "./StatGrid";
export { ChartCard, type ChartCardProps } from "./ChartCard";
export { CHART_SERIES, CHART_GRID, CHART_AXIS } from "./chart-colors";
export { ReportPage, type ReportColumn, type ReportPageProps } from "./ReportPage";
export {
  MoneyInput,
  DateField,
  CpfField,
  PhoneField,
  type MoneyInputProps,
  type DateFieldProps,
  type MaskedDigitsProps,
} from "./fields";
export { PersonAvatar, type PersonAvatarProps, type PersonAvatarSize } from "./PersonAvatar";
export { ConfirmDialog, type ConfirmDialogProps } from "./ConfirmDialog";
export { EmptyState, type EmptyStateProps } from "./EmptyState";
export { ComingSoonPage, type ComingSoonPageProps } from "./ComingSoonPage";
export { StatusBadge, type StatusBadgeProps, type StatusTone } from "./StatusBadge";
export { statusProps, type StatusMap } from "./status";
export { IconButton, type IconButtonProps } from "./IconButton";
export { ExportMenu, type ExportMenuProps } from "./ExportMenu";
