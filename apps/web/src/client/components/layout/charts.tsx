import {
	ANIMATION_PROPS,
	BAR_RADIUS,
	ChartFrame as BasaltChartFrame,
	type ChartFrameProps as BasaltChartFrameProps,
	CHART_PLOT_MARGIN,
	type ChartAccessibilityProps,
	ChartLegend,
	type ChartLegendShape,
	type ChartSeriesDescriptor,
	ChartTooltip,
	ChartTooltipRow,
	cartesianAxisProps,
	chartTooltipProps,
	formatChartNumber,
	GRID_PROPS,
	getChartColor,
	type NamedValue,
	RESPONSIVE_CONTAINER_PROPS,
	seriesColor,
} from "@nocoo/basalt/components/chart";
import { cloneElement, type ReactElement, type ReactNode } from "react";
import {
	Area,
	Bar,
	CartesianGrid,
	Cell,
	ComposedChart,
	Line,
	Pie,
	PieChart,
	AreaChart as RechartsAreaChart,
	BarChart as RechartsBarChart,
	ReferenceLine,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import { chartColor } from "../../lib/chart-theme";
import { formatDate } from "../../lib/format";

export type ChartFrameProps = Omit<BasaltChartFrameProps, "children"> & {
	children: ReactElement<{
		accessibilityLayer?: boolean;
		"aria-label"?: string;
	}>;
	accessibilityLayer?: boolean;
};
export type ChartShellProps = ChartFrameProps & { legend?: ReactNode };

export function ChartFrame({
	ariaLabel,
	children,
	className,
	accessibilityLayer = true,
	...props
}: ChartFrameProps) {
	const child = cloneElement(children, {
		accessibilityLayer: children.props.accessibilityLayer ?? accessibilityLayer,
		"aria-label": children.props["aria-label"] ?? ariaLabel,
	});
	return (
		<BasaltChartFrame
			ariaLabel={ariaLabel}
			className={className ? `giraffe-chart ${className}` : "giraffe-chart"}
			{...props}
		>
			<ResponsiveContainer {...RESPONSIVE_CONTAINER_PROPS}>{child}</ResponsiveContainer>
		</BasaltChartFrame>
	);
}
export const ChartShell = ChartFrame;

type CommonChartProps = {
	data: Record<string, unknown>[];
	series: ChartSeriesDescriptor[];
	ariaLabel: string;
	className?: string;
	summary?: ReactNode;
};

export function AreaChart({
	data,
	series,
	ariaLabel,
	className = "h-56 w-full",
	showAxes = false,
	showLegend = false,
	valueFormatter = formatChartNumber,
	xValueFormatter,
	summary,
}: CommonChartProps & {
	showAxes?: boolean;
	showLegend?: boolean;
	valueFormatter?: (value: number) => string;
	xValueFormatter?: (value: string | number) => string;
}) {
	return (
		<ChartFrame
			ariaLabel={ariaLabel}
			className={className}
			legend={showLegend ? <ChartLegend items={series} shape="area" /> : null}
			summary={summary}
		>
			<RechartsAreaChart data={data} margin={CHART_PLOT_MARGIN}>
				{showAxes ? <CartesianGrid {...GRID_PROPS} /> : null}
				<XAxis
					dataKey="x"
					{...cartesianAxisProps(!showAxes)}
					{...(xValueFormatter ? { tickFormatter: xValueFormatter } : {})}
					minTickGap={24}
				/>
				<YAxis {...cartesianAxisProps(!showAxes)} allowDecimals={false} width={36} />
				<Tooltip
					{...chartTooltipProps({ formatter: valueFormatter, cursor: "line" })}
					{...(xValueFormatter ? { labelFormatter: (v) => xValueFormatter(String(v)) } : {})}
				/>
				{series.map((item, index) => {
					const color = seriesColor(item, index) ?? getChartColor(index);
					return (
						<Area
							key={item.key}
							type="monotone"
							dataKey={item.key}
							name={item.label ?? item.key}
							stroke={color}
							fill={color}
							fillOpacity={0.18}
							strokeWidth={2}
							{...ANIMATION_PROPS}
						/>
					);
				})}
			</RechartsAreaChart>
		</ChartFrame>
	);
}

function SharedBarChart({
	data,
	series,
	ariaLabel,
	className = "h-56 w-full",
	showAxes = false,
	showLegend = false,
	valueFormatter = formatChartNumber,
	summary,
	stacked = false,
}: CommonChartProps & {
	showAxes?: boolean;
	showLegend?: boolean;
	valueFormatter?: (value: number) => string;
	stacked?: boolean;
}) {
	return (
		<ChartFrame
			ariaLabel={ariaLabel}
			className={className}
			legend={showLegend ? <ChartLegend items={series} shape="bar" /> : null}
			summary={summary}
		>
			<RechartsBarChart data={data} margin={CHART_PLOT_MARGIN}>
				{showAxes ? <CartesianGrid {...GRID_PROPS} /> : null}
				<XAxis dataKey="x" {...cartesianAxisProps(!showAxes)} minTickGap={16} />
				<YAxis {...cartesianAxisProps(!showAxes)} allowDecimals={false} width={36} />
				<Tooltip {...chartTooltipProps({ formatter: valueFormatter, cursor: "bar" })} />
				{series.map((item, index) => (
					<Bar
						key={item.key}
						dataKey={item.key}
						name={item.label ?? item.key}
						fill={seriesColor(item, index) ?? getChartColor(index)}
						{...(stacked ? { stackId: "stack" } : { radius: BAR_RADIUS.vertical })}
						{...ANIMATION_PROPS}
					/>
				))}
			</RechartsBarChart>
		</ChartFrame>
	);
}

export const BarChart = (props: Omit<Parameters<typeof SharedBarChart>[0], "stacked">) => (
	<SharedBarChart {...props} stacked={false} />
);
export const StackedBarChart = (props: Omit<Parameters<typeof SharedBarChart>[0], "stacked">) => (
	<SharedBarChart {...props} stacked />
);

// Basalt's stock donut fixes its radius at 48px; size the ring relative to card space.
export function DonutChart({
	data,
	series,
	ariaLabel = "环形图",
	className = "h-56 w-full",
	showLegend = false,
	valueFormatter = formatChartNumber,
	...accessibility
}: ChartAccessibilityProps & {
	data: NamedValue[];
	series?: ChartSeriesDescriptor[];
	ariaLabel?: string;
	className?: string;
	showLegend?: boolean;
	valueFormatter?: (value: number) => string;
}) {
	const items = data.map((point, index) => {
		const descriptor = series?.find((item) => item.key === point.name);
		return {
			key: point.name,
			label: descriptor?.label ?? point.name,
			color: descriptor?.color ?? chartColor(index),
		};
	});
	return (
		<ChartFrame
			ariaLabel={ariaLabel}
			className={className}
			legend={showLegend ? <ChartLegend items={items} shape="bar" /> : null}
			{...accessibility}
		>
			<PieChart>
				<Pie
					data={data}
					dataKey="value"
					nameKey="name"
					innerRadius="52%"
					outerRadius="86%"
					stroke="none"
					{...ANIMATION_PROPS}
				>
					{items.map((item) => (
						<Cell key={item.key} fill={item.color} />
					))}
				</Pie>
				<Tooltip {...chartTooltipProps({ formatter: valueFormatter, cursor: false })} />
			</PieChart>
		</ChartFrame>
	);
}

export const chartAxisLabel = (value: string, side: "left" | "right") => ({
	value,
	angle: -90,
	position: side,
	offset: -2,
	style: {
		fill: "var(--color-basalt-muted-foreground)",
		fontSize: 12,
		textAnchor: "middle" as const,
	},
});

const SECONDARY_Y_AXIS = {
	hide: false,
	axisLine: false,
	tickLine: false,
	tick: { fill: "var(--color-basalt-muted-foreground)", fontSize: 12 },
} as const;

export type TimeSeriesAxis = {
	label?: string;
	width?: number;
	domain?: [number, number];
	ticks?: readonly number[];
	tickFormatter?: (value: number) => string;
	allowDecimals?: boolean;
	allowDataOverflow?: boolean;
	secondaryStyle?: boolean;
};
export type TimeSeriesBar = {
	key: string;
	name?: string;
	color: string;
	stackId?: string;
	radius?: [number, number, number, number];
	fillOpacity?: number;
};
export type TimeSeriesLine = {
	key: string;
	name?: string;
	color: string;
	axis?: "left" | "right";
	type?: "monotone" | "stepAfter" | "linear";
};
export type TimeSeriesTooltipRow<T> = {
	label: string;
	color?: string;
	hideIndicator?: boolean;
	value: (row: T) => string;
};

/** Declarative single- or dual-axis Recharts ComposedChart sharing Basalt axes, legend and tooltip. */
export function TimeSeriesChart<T extends Record<string, unknown>>({
	data,
	xKey = "x",
	xFormat = (value) => formatDate(value).slice(5, 10),
	minTickGap = 24,
	ariaLabel,
	size,
	className,
	summary,
	legend,
	margin = { top: 8, right: 12, bottom: 0, left: 16 },
	barCategoryGap = 1,
	stackOffset,
	zeroLine = false,
	leftAxis,
	rightAxis,
	bars = [],
	lines = [],
	cursor = "bar",
	tooltipTitle,
	tooltipRows,
	tooltipFormatter,
	tooltipLabelFormatter,
}: {
	data: readonly T[];
	xKey?: string;
	xFormat?: (value: string) => string;
	minTickGap?: number;
	ariaLabel: string;
	size?: string;
	className?: string;
	summary?: ReactNode;
	legend?: { items: ChartSeriesDescriptor[]; shape?: ChartLegendShape } | null;
	margin?: { top: number; right: number; bottom: number; left: number };
	barCategoryGap?: number;
	stackOffset?: "sign" | "none";
	zeroLine?: boolean;
	leftAxis?: TimeSeriesAxis;
	rightAxis?: TimeSeriesAxis;
	bars?: readonly TimeSeriesBar[];
	lines?: readonly TimeSeriesLine[];
	cursor?: "bar" | "line";
	tooltipTitle?: (row: T) => string;
	tooltipRows?: readonly TimeSeriesTooltipRow<T>[];
	tooltipFormatter?: (value: number) => string;
	tooltipLabelFormatter?: (value: string) => string;
}) {
	return (
		<ChartFrame
			ariaLabel={ariaLabel}
			{...(size ? { size } : {})}
			{...(className ? { className } : {})}
			legend={legend ? <ChartLegend items={legend.items} shape={legend.shape ?? "bar"} /> : null}
			summary={summary}
		>
			<ComposedChart
				data={[...data]}
				margin={margin}
				barCategoryGap={barCategoryGap}
				{...(stackOffset ? { stackOffset } : {})}
			>
				<CartesianGrid {...GRID_PROPS} />
				<XAxis
					dataKey={xKey}
					{...cartesianAxisProps()}
					tickFormatter={(value) => xFormat(String(value))}
					minTickGap={minTickGap}
				/>
				<YAxis
					yAxisId="left"
					{...cartesianAxisProps()}
					allowDecimals={leftAxis?.allowDecimals ?? false}
					width={leftAxis?.width ?? 44}
					{...(leftAxis?.domain ? { domain: leftAxis.domain } : {})}
					{...(leftAxis?.ticks ? { ticks: [...leftAxis.ticks] } : {})}
					{...(leftAxis?.tickFormatter ? { tickFormatter: leftAxis.tickFormatter } : {})}
					{...(leftAxis?.label ? { label: chartAxisLabel(leftAxis.label, "left") } : {})}
				/>
				{rightAxis ? (
					<YAxis
						yAxisId="right"
						orientation="right"
						{...(rightAxis.secondaryStyle ? SECONDARY_Y_AXIS : cartesianAxisProps())}
						allowDecimals={rightAxis.allowDecimals ?? true}
						width={rightAxis.width ?? 40}
						{...(rightAxis.domain ? { domain: rightAxis.domain } : {})}
						{...(rightAxis.ticks ? { ticks: [...rightAxis.ticks] } : {})}
						{...(rightAxis.allowDataOverflow ? { allowDataOverflow: true } : {})}
						{...(rightAxis.tickFormatter ? { tickFormatter: rightAxis.tickFormatter } : {})}
					/>
				) : null}
				{zeroLine ? (
					<ReferenceLine yAxisId="left" y={0} stroke="var(--color-basalt-border)" />
				) : null}
				{tooltipRows && tooltipTitle ? (
					<Tooltip
						{...chartTooltipProps({ cursor })}
						content={({ active, payload }) => {
							const row = payload?.[0]?.payload as T | undefined;
							if (!active || !row) return null;
							return (
								<ChartTooltip className="flex min-w-44 flex-col gap-1 text-basalt-sm">
									<strong className="mb-1 font-semibold">{tooltipTitle(row)}</strong>
									{tooltipRows.map((entry) => (
										<ChartTooltipRow
											key={entry.label}
											label={entry.label}
											{...(entry.color ? { color: entry.color } : {})}
											{...(entry.hideIndicator ? { hideIndicator: true } : {})}
											value={entry.value(row)}
										/>
									))}
								</ChartTooltip>
							);
						}}
					/>
				) : (
					<Tooltip
						{...chartTooltipProps({
							cursor,
							...(tooltipFormatter ? { formatter: tooltipFormatter } : {}),
						})}
						{...(tooltipLabelFormatter
							? { labelFormatter: (value) => tooltipLabelFormatter(String(value)) }
							: {})}
					/>
				)}
				{bars.map((bar) => (
					<Bar
						key={bar.key}
						yAxisId="left"
						dataKey={bar.key}
						{...(bar.name ? { name: bar.name } : {})}
						{...(bar.stackId ? { stackId: bar.stackId } : {})}
						fill={bar.color}
						{...(bar.fillOpacity !== undefined ? { fillOpacity: bar.fillOpacity } : {})}
						{...(bar.radius ? { radius: bar.radius } : {})}
						{...ANIMATION_PROPS}
					/>
				))}
				{lines.map((line) => (
					<Line
						key={line.key}
						yAxisId={line.axis ?? "right"}
						dataKey={line.key}
						{...(line.name ? { name: line.name } : {})}
						{...(line.type ? { type: line.type } : {})}
						stroke={line.color}
						strokeWidth={2}
						dot={false}
						connectNulls={false}
						{...ANIMATION_PROPS}
					/>
				))}
			</ComposedChart>
		</ChartFrame>
	);
}

export function Sparkline({
	data,
	series,
	ariaLabel,
	className = "h-10 w-28",
	summary,
}: CommonChartProps) {
	return (
		<ChartFrame ariaLabel={ariaLabel} className={className} summary={summary}>
			<RechartsBarChart
				data={data}
				margin={{ top: 0, right: 0, bottom: 0, left: 0 }}
				barCategoryGap="12%"
				barGap={1}
			>
				<XAxis dataKey="x" hide />
				<YAxis hide />
				{series.map((item, index) => (
					<Bar
						key={item.key}
						dataKey={item.key}
						name={item.label ?? item.key}
						fill={seriesColor(item, index) ?? getChartColor(index)}
						radius={1}
						{...ANIMATION_PROPS}
					/>
				))}
			</RechartsBarChart>
		</ChartFrame>
	);
}

export function SlotBarChart({
	items,
	ariaLabel,
	heightClass = "h-5",
	className = "",
}: {
	items: readonly { color: string; height: number }[];
	ariaLabel: string;
	heightClass?: string;
	className?: string;
}) {
	return (
		<div
			role="img"
			aria-label={ariaLabel}
			className={`flex items-end gap-1 ${heightClass} ${className}`.trim()}
		>
			{items.map((item, index) => (
				<span
					// biome-ignore lint/suspicious/noArrayIndexKey: static slot bars have no stable id
					key={`${index}-${item.color}`}
					className={`min-w-0 flex-1 rounded-basalt-xs ${item.color}`}
					style={{ height: `${Math.max(0, Math.min(1, item.height)) * 100}%` }}
				/>
			))}
		</div>
	);
}
