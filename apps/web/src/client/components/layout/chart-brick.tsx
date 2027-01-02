import { LayerCard } from "@nocoo/basalt/components/layer-card";
import { Text } from "@nocoo/basalt/components/text";
import { ChartNoAxesCombined } from "@nocoo/basalt/icons";
import type { ReactNode } from "react";
import { HelpTooltip } from "./help-tooltip";
import { IconLabel } from "./icon-label";

export function ChartBrick({
	title,
	description,
	children,
	as = "h3",
	className = "h-full",
	bodyClassName = "flex flex-1 flex-col",
	flush = false,
}: {
	title: string;
	description?: string;
	children: ReactNode;
	as?: "h2" | "h3";
	className?: string;
	bodyClassName?: string;
	flush?: boolean;
}) {
	return (
		<LayerCard className={`min-w-0 ${className}`.trim()}>
			<LayerCard.Header divided={flush}>
				<div className="flex items-center gap-2">
					<Text as={as} variant="heading">
						<IconLabel icon={ChartNoAxesCombined}>{title}</IconLabel>
					</Text>
					{description ? <HelpTooltip label={`${title}说明`}>{description}</HelpTooltip> : null}
				</div>
			</LayerCard.Header>
			{flush ? children : <LayerCard.Body className={bodyClassName}>{children}</LayerCard.Body>}
		</LayerCard>
	);
}

export function ChartEmpty({ label }: { label: string }) {
	return (
		<div className="flex min-h-56 items-center justify-center">
			<p className="text-sm text-basalt-muted-foreground" role="status">
				{label}
			</p>
		</div>
	);
}

export function ChartRow({ children }: { children: ReactNode }) {
	return <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2">{children}</div>;
}
