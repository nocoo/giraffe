import { LayerCard } from "@nocoo/basalt/components/layer-card";
import { Skeleton } from "@nocoo/basalt/components/skeleton";

function keys(count: number, prefix: string) {
	return Array.from({ length: count }, (_, i) => `${prefix}-${i.toString()}`);
}

export function TableSkeleton({
	label,
	columns = 4,
	rows = 8,
}: {
	label: string;
	columns?: number;
	rows?: number;
}) {
	const narrow = keys(Math.max(0, Math.min(columns, 6) - 1), "col");
	return (
		<div role="status" aria-label={label}>
			<LayerCard padding="none">
				<div className="giraffe-skeleton-row border-b border-basalt-border">
					<Skeleton height={10} width={96} />
					{narrow.map((id) => (
						<Skeleton key={id} height={10} width={64} />
					))}
				</div>
				{keys(rows, "row").map((id, i) => (
					<div key={id} className="giraffe-skeleton-row">
						<div className="flex min-w-0 items-center gap-3">
							<Skeleton height={32} width={32} className="shrink-0 rounded-basalt-md" />
							<div className="min-w-0 flex-1 space-y-2">
								<Skeleton height={12} width={`${37 + (i % 3) * 10}%`} />
								<Skeleton height={10} width={`${60 + (i % 4) * 6}%`} />
							</div>
						</div>
						{narrow.map((col) => (
							<Skeleton key={col} height={12} width={64} />
						))}
					</div>
				))}
			</LayerCard>
		</div>
	);
}

export function PageSkeleton({
	label,
	cards = 3,
	rows = 5,
	columns = 4,
}: {
	label: string;
	cards?: number;
	rows?: number;
	columns?: number;
}) {
	return (
		<div role="status" aria-label={label} className="space-y-4">
			{cards > 0 ? (
				<div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
					{keys(cards, "card").map((id) => (
						<LayerCard key={id} padding="md" className="space-y-3">
							<Skeleton height={10} width="35%" />
							<Skeleton height={24} width="45%" />
							<Skeleton height={10} width="65%" />
						</LayerCard>
					))}
				</div>
			) : null}
			{rows > 0 ? <TableSkeleton label={label} columns={columns} rows={rows} /> : null}
		</div>
	);
}

export const ListPageSkeleton = ({
	label,
	cards = ["columns", "rank", "bars"],
	columns = 5,
	rows = 8,
}: {
	label: string;
	cards?: ("bars" | "rank" | "columns")[];
	columns?: number;
	rows?: number;
}) => <PageSkeleton label={label} cards={cards.length} columns={columns} rows={rows} />;

export const DetailSkeleton = ({ label }: { label: string }) => (
	<PageSkeleton label={label} cards={3} rows={0} />
);
export const InsightsSkeleton = ({ label }: { label: string }) => (
	<PageSkeleton label={label} cards={4} rows={5} />
);
export const ChartSkeleton = ({ label }: { label: string }) => (
	<PageSkeleton label={label} cards={1} rows={0} />
);
export const PeopleSkeleton = ({ label, rows = 6 }: { label: string; rows?: number }) => (
	<TableSkeleton label={label} columns={2} rows={rows} />
);
export const CiSkeleton = ({ label }: { label: string }) => (
	<PageSkeleton label={label} cards={3} rows={4} />
);
export const RepoDetailSkeleton = ({ label }: { label: string }) => (
	<PageSkeleton label={label} cards={3} rows={4} />
);
export const ActivitySkeleton = ({
	label,
	compact = false,
}: {
	label: string;
	compact?: boolean;
}) => <PageSkeleton label={label} cards={compact ? 6 : 4} rows={0} />;
export const RefreshSkeleton = ({ label }: { label: string }) => (
	<PageSkeleton label={label} cards={4} rows={5} />
);
export const RouteSkeleton = ({ label = "加载页面" }: { label?: string }) => (
	<PageSkeleton label={label} cards={3} rows={5} />
);

export function IdentitySkeleton() {
	return (
		<div role="status" aria-label="加载身份" className="flex items-center gap-3">
			<Skeleton variant="circle" height={40} width={40} />
			<div className="min-w-0 flex-1 space-y-2">
				<Skeleton height={14} width="30%" />
				<Skeleton height={12} width="48%" />
			</div>
		</div>
	);
}
