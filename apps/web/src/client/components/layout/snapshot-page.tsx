import { toast } from "@nocoo/basalt";
import { LayerCard } from "@nocoo/basalt/components/layer-card";
import { PageHeader } from "@nocoo/basalt/components/page-header";
import { type ReactNode, useMemo, useState } from "react";
import type { FactoryViewSnapshot } from "../../../lib/factory-types";
import { catchLoad } from "../../lib/error-ui";
import { factoryDays, factoryFreshness, loadFactory } from "../../viewmodels/factory";
import { RepositoryScopeFilter, ScopeEmpty } from "./repository-scope";
import { SnapshotPending } from "./snapshot-pending";
import { useSnapshotRead } from "./use-snapshot-read";

export function useSnapshotState<T>(load: () => Promise<T | { missing: true }>, enabled = true) {
	const [snap, setSnap] = useState<T | { missing: true } | null>(null);
	const onError = (err: unknown) => {
		const missing = catchLoad(err, (message) => toast.danger(message));
		if (missing) setSnap(missing);
	};
	useSnapshotRead(load, setSnap, onError, enabled);
	return [snap, setSnap, onError] as const;
}

export function useFactoryTrend() {
	const [factory, setFactory] = useState<FactoryViewSnapshot | null>(null);
	useSnapshotRead(
		loadFactory,
		(snapshot) => setFactory("missing" in snapshot ? null : snapshot),
		() => undefined,
	);
	const days = useMemo(() => (factory ? factoryDays(factory) : []), [factory]);
	return { factory, days, freshness: factoryFreshness(factory?.repos ?? []) };
}

export function useFilterPicks<T extends Record<string, string>>(
	initial: T,
	onChange?: () => void,
) {
	const [picked, setPicked] = useState<T>(initial);
	const pick = (key: keyof T) => (value: string) => {
		setPicked((old) => ({ ...old, [key]: value }));
		onChange?.();
	};
	const clear = (key?: string) => {
		setPicked((old) => (key ? { ...old, [key]: "" } : initial));
		onChange?.();
	};
	return { picked, pick, clear };
}

export function SnapshotPage<T>({
	title,
	description,
	state,
	skeleton,
	filters,
	missingBody,
	missingActions,
	missingScopeEmpty = false,
	actions,
	scopeCount,
	className = "space-y-6",
	children,
}: {
	title: string;
	description?: string;
	state: T | { missing: true } | null;
	skeleton: ReactNode;
	filters?: ReactNode;
	missingBody?: ReactNode;
	missingActions?: ReactNode;
	missingScopeEmpty?: boolean;
	actions?: (data: T) => ReactNode;
	scopeCount?: (data: T) => number;
	className?: string;
	children: (data: T) => ReactNode;
}) {
	if (state && typeof state === "object" && "missing" in state) {
		return (
			<div className="space-y-8">
				<PageHeader
					title={title}
					{...(description ? { description } : {})}
					actions={missingActions ?? <RepositoryScopeFilter />}
				/>
				{missingScopeEmpty ? <ScopeEmpty count={0} /> : null}
				<LayerCard>
					<LayerCard.Body>{missingBody ?? <SnapshotPending state={state} />}</LayerCard.Body>
				</LayerCard>
			</div>
		);
	}
	if (!state) {
		return (
			<div className="space-y-8">
				<PageHeader
					title={title}
					{...(description ? { description } : {})}
					actions={<RepositoryScopeFilter />}
				/>
				{skeleton}
			</div>
		);
	}
	return (
		<div className={`giraffe-page-motion ${className}`}>
			<PageHeader
				title={title}
				{...(description ? { description } : {})}
				{...(filters ? { filters } : {})}
				actions={actions ? actions(state) : <RepositoryScopeFilter />}
			/>
			{scopeCount ? <ScopeEmpty count={scopeCount(state)} /> : null}
			{children(state)}
		</div>
	);
}
