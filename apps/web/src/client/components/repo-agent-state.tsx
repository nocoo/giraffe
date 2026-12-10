import { Button } from "@nocoo/basalt";
import { DescriptionList } from "@nocoo/basalt/components/description-list";
import { LayerCard } from "@nocoo/basalt/components/layer-card";
import { SectionRule } from "@nocoo/basalt/components/section-rule";
import { type ReactNode, useEffect, useState } from "react";
import type { AgentStateStatus, RepoAgentState } from "../../lib/repo-agent-state";
import type { RepoMeta } from "../../lib/repo-meta";
import { formatDate } from "../lib/format";
import { agentStatePresentation, loadRepoAgentState } from "../viewmodels/repo-agent-state";
import { categoryLabel, loadRepoMeta } from "../viewmodels/repo-meta";
import { CandyBadge } from "./layout/candy-badge";

export function AgentStateBadge({ status }: { status: AgentStateStatus | null | undefined }) {
	if (!status) return null;
	const presentation = agentStatePresentation({ status });
	return (
		<CandyBadge tone={presentation.tone} aria-label={`管家状态：${status}`}>
			管家 · {presentation.label}
		</CandyBadge>
	);
}

function AsyncRepoCard<T>({
	owner,
	name,
	title,
	load,
	isEmpty,
	render,
}: {
	owner: string;
	name: string;
	title: string;
	load: (owner: string, name: string) => Promise<T | { missing: true }>;
	isEmpty: (value: T | { missing: true }) => boolean;
	render: (value: T) => ReactNode;
}) {
	const [attempt, setAttempt] = useState(0);
	const [state, setState] = useState<{
		key: string;
		value: T | { missing: true } | null;
		failed: boolean;
	}>({ key: "", value: null, failed: false });
	const key = `${owner}/${name}/${attempt}`;
	useEffect(() => {
		let cancelled = false;
		void load(owner, name)
			.then((value) => {
				if (!cancelled) setState({ key, value, failed: false });
			})
			.catch(() => {
				if (!cancelled) setState({ key, value: null, failed: true });
			});
		return () => {
			cancelled = true;
		};
	}, [owner, name, key, load]);
	const current = state.key === key ? state : { value: null, failed: false };
	return (
		<SectionRule title={title}>
			<LayerCard padding="md">
				{current.failed ? (
					<div role="status" className="flex flex-wrap items-center gap-2 text-sm">
						<span>{title}暂时不可用</span>
						<Button size="sm" variant="outline" onClick={() => setAttempt((v) => v + 1)}>
							重试
						</Button>
					</div>
				) : !current.value ? (
					<p role="status" className="text-sm text-basalt-muted-foreground">
						读取{title}…
					</p>
				) : isEmpty(current.value) ? (
					<p className="text-sm text-basalt-muted-foreground">暂无{title}</p>
				) : (
					render(current.value as T)
				)}
			</LayerCard>
		</SectionRule>
	);
}

export function RepoAgentStateCard({ owner, name }: { owner: string; name: string }) {
	return (
		<AsyncRepoCard<RepoAgentState>
			owner={owner}
			name={name}
			title="管家备注"
			load={loadRepoAgentState}
			isEmpty={(value) => "missing" in value || !value.payload}
			render={(saved) => {
				const presentation = agentStatePresentation(saved.payload);
				return (
					<div className="space-y-3">
						<div className="flex flex-wrap items-center gap-2">
							<AgentStateBadge status={presentation.status} />
							{saved.repo_removed ? (
								<CandyBadge tone="gray">仓库已移除 · 备注保留</CandyBadge>
							) : null}
						</div>
						<p className="break-words text-sm">{presentation.summary ?? "未提供摘要"}</p>
						<DescriptionList columns={3}>
							<DescriptionList.Item term="最近审阅">
								{formatDate(presentation.lastReviewedAt)}
							</DescriptionList.Item>
							<DescriptionList.Item term="更新时间">
								{formatDate(saved.updated_at)}
							</DescriptionList.Item>
							<DescriptionList.Item term="修订">{saved.revision}</DescriptionList.Item>
						</DescriptionList>
					</div>
				);
			}}
		/>
	);
}

export function RepoMetaCard({ owner, name }: { owner: string; name: string }) {
	return (
		<AsyncRepoCard<RepoMeta>
			owner={owner}
			name={name}
			title="仓库档案"
			load={loadRepoMeta}
			isEmpty={(value) => "missing" in value}
			render={(meta) => (
				<DescriptionList columns={2}>
					<DescriptionList.Item term="创建时间">{formatDate(meta.created_at)}</DescriptionList.Item>
					<DescriptionList.Item term="分类">{categoryLabel(meta.category)}</DescriptionList.Item>
				</DescriptionList>
			)}
		/>
	);
}
