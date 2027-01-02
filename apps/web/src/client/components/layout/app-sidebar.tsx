import {
	Avatar,
	AvatarFallback,
	AvatarImage,
	Sidebar as BasaltSidebar,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
	CommandPalette,
	Link,
	SidebarBrand,
	SidebarFooter,
	SidebarGroup,
	SidebarHeader,
	SidebarItem,
	SidebarNav,
	SidebarSearch,
	SidebarToggle,
	SidebarUser,
	toast,
} from "@nocoo/basalt";
import {
	Activity,
	Box,
	CalendarDays,
	CircleDot,
	Factory,
	GitPullRequest,
	Inbox,
	type LucideIcon,
	RefreshCw,
	Settings,
	ShieldAlert,
	Workflow,
	Wrench,
} from "@nocoo/basalt/icons";
import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { APP_VERSION } from "../../../lib/version";
import { reportError } from "../../lib/error-ui";
import { initials } from "../../lib/format";
import { NAV_GROUPS, paletteItems } from "../../lib/navigation";
import { displayName, loadMe, type MeIdentity } from "../../viewmodels/accounts";
import { cachedRepoRows } from "../../viewmodels/repos";
import { ProjectLabel, ProjectMark, useProjectIdentity } from "./project-identity";

const ICONS: Record<string, LucideIcon> = {
	CalendarDays,
	Factory,
	Box,
	CircleDot,
	GitPullRequest,
	Activity,
	ShieldAlert,
	Inbox,
	RefreshCw,
	Settings,
	Workflow,
	Wrench,
};

function NavIcon({ name, className }: { name: string; className?: string }) {
	const Icon = ICONS[name] ?? Box;
	return <Icon className={className ?? "h-4 w-4 shrink-0"} strokeWidth={1.5} aria-hidden="true" />;
}

function navActive(pathname: string, href: string): boolean {
	if (href === "/repos") {
		return pathname === "/repos" || pathname.startsWith("/repos/");
	}
	return pathname === href;
}

function commandSearchMatches(value: string, query: string) {
	const tokens = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
	const normalizedValue = value.toLocaleLowerCase();
	return tokens.every((token) => normalizedValue.includes(token));
}

interface SidebarProps {
	/** Accessible name for the complementary landmark. */
	ariaLabel: string;
	variant?: "desktop" | "mobile";
	onNavigate?: () => void;
	onDismiss?: () => void;
}

function GiraffeSidebarBody({
	variant,
	onNavigate,
	onDismiss,
}: {
	variant?: SidebarProps["variant"];
	onNavigate?: () => void;
	onDismiss?: () => void;
}) {
	const project = useProjectIdentity("nocoo/giraffe");
	const { pathname } = useLocation();
	const navigate = useNavigate();
	const [searchOpen, setSearchOpen] = useState(false);
	const [searchQuery, setSearchQuery] = useState("");
	const [me, setMe] = useState<MeIdentity | null>(null);

	const handleSearchOpenChange = useCallback((open: boolean) => {
		setSearchOpen(open);
		if (!open) {
			setSearchQuery("");
		}
	}, []);

	const openSearch = useCallback(() => {
		setSearchQuery("");
		setSearchOpen(true);
	}, []);

	useEffect(() => {
		void loadMe()
			.then(setMe)
			.catch((err: unknown) => {
				const ui = reportError(err);
				if (ui.kind === "toast") {
					toast.danger(ui.message);
				}
			});
	}, []);

	const handleSelect = useCallback(
		(href: string) => {
			handleSearchOpenChange(false);
			navigate(href);
		},
		[handleSearchOpenChange, navigate],
	);

	const items = paletteItems(cachedRepoRows());
	const navItems = items.filter(
		(item) => !item.href.startsWith("/repos/") && commandSearchMatches(item.label, searchQuery),
	);
	const repoItems = items.filter(
		(item) => item.href.startsWith("/repos/") && commandSearchMatches(item.label, searchQuery),
	);
	const name = me ? displayName(me) : "Giraffe";
	const email = me?.email;
	const avatar = (
		<Avatar>
			{me?.avatar ? <AvatarImage src={me.avatar} alt={name} /> : null}
			<AvatarFallback>{initials(name)}</AvatarFallback>
		</Avatar>
	);

	const brandTitle = project?.title ?? "Giraffe";
	const brandLogo = (
		<Link
			href="/"
			aria-label="Giraffe 首页"
			className="text-basalt-foreground no-underline hover:no-underline"
		>
			<ProjectMark project={project} navigation size={24} alt="" fallbackSrc="/logo-32.png" />
		</Link>
	);

	return (
		<>
			<SidebarHeader>
				<SidebarBrand
					logo={brandLogo}
					name={brandTitle}
					version={`v${APP_VERSION}`}
					action={
						variant === "mobile" ? (
							<SidebarToggle
								mode="dismiss"
								dismissLabel="关闭导航菜单"
								{...(onDismiss ? { onDismiss } : {})}
							/>
						) : (
							<SidebarToggle expandLabel="展开侧栏" collapseLabel="折叠侧栏" />
						)
					}
				/>
			</SidebarHeader>
			<SidebarNav aria-label="主导航">
				<SidebarSearch registerShortcut={variant !== "mobile"} shortcut="⌘K" onClick={openSearch}>
					搜索
				</SidebarSearch>
				{NAV_GROUPS.map((group) => (
					<SidebarGroup key={group.label} label={group.label}>
						{group.items.map((item) => (
							<SidebarItem
								key={item.href}
								href={item.href}
								active={navActive(pathname, item.href)}
								icon={<NavIcon name={item.icon} />}
								label={item.label}
								onClick={onNavigate}
							/>
						))}
					</SidebarGroup>
				))}
			</SidebarNav>
			<SidebarFooter>
				<SidebarUser
					name={name}
					email={email}
					avatar={avatar}
					tooltip={name}
					signOutHref="/cdn-cgi/access/logout"
					signOutLabel="退出登录"
				/>
			</SidebarFooter>
			<CommandPalette open={searchOpen} onOpenChange={handleSearchOpenChange} shouldFilter={false}>
				<CommandInput
					placeholder="搜索页面或仓库"
					value={searchQuery}
					onValueChange={setSearchQuery}
					onInput={(event) => {
						setSearchQuery(event.currentTarget.value);
					}}
				/>
				<CommandList>
					<CommandEmpty>没有匹配项</CommandEmpty>
					{navItems.length > 0 ? (
						<CommandGroup heading="导航">
							{navItems.map((item) => (
								<CommandItem
									key={item.href}
									value={`${item.label} ${item.href}`}
									onSelect={() => handleSelect(item.href)}
									className="cursor-pointer gap-basalt-space-lg"
								>
									<NavIcon name={item.icon} className="text-basalt-muted-foreground" />
									<span>{item.label}</span>
								</CommandItem>
							))}
						</CommandGroup>
					) : null}
					{repoItems.length > 0 ? (
						<CommandGroup heading="仓库">
							{repoItems.map((item) => (
								<CommandItem
									key={item.href}
									value={`${item.label} ${item.href}`}
									onSelect={() => handleSelect(item.href)}
									className="cursor-pointer gap-basalt-space-lg"
								>
									<ProjectLabel repo={item.label} />
								</CommandItem>
							))}
						</CommandGroup>
					) : null}
				</CommandList>
			</CommandPalette>
		</>
	);
}

export function AppSidebar({
	ariaLabel,
	variant = "desktop",
	onNavigate,
	onDismiss,
}: SidebarProps) {
	return (
		<BasaltSidebar aria-label={ariaLabel} resizable={false}>
			<GiraffeSidebarBody
				variant={variant}
				{...(onNavigate ? { onNavigate } : {})}
				{...(onDismiss ? { onDismiss } : {})}
			/>
		</BasaltSidebar>
	);
}
