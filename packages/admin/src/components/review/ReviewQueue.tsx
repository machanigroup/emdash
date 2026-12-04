/**
 * "Needs my review": entries in review on this site that the signed-in person
 * may approve and hasn't yet, oldest submission first.
 */

import { Banner, Loader } from "@cloudflare/kumo";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { SealCheck } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { fetchManifest } from "../../lib/api";
import { fetchReviewQueue, REVIEW_QUEUE_QUERY_KEY } from "../../lib/api/review.js";
import { SiteContext } from "../multisite/SiteContext.js";
import { UserAvatar } from "../UserAvatar.js";

export function ReviewQueue() {
	const { t, i18n } = useLingui();
	const { data, isLoading, error } = useQuery({
		queryKey: REVIEW_QUEUE_QUERY_KEY,
		queryFn: fetchReviewQueue,
	});
	const { data: manifest } = useQuery({ queryKey: ["manifest"], queryFn: fetchManifest });
	const dateFormat = new Intl.DateTimeFormat(i18n.locale, {
		dateStyle: "medium",
		timeStyle: "short",
	});

	return (
		<div className="max-w-4xl pb-6">
			<SiteContext className="mb-4" />
			<h1 className="text-2xl font-semibold leading-tight text-balance">{t`Needs my review`}</h1>
			<p className="mt-1.5 max-w-2xl text-sm leading-5 text-pretty text-kumo-subtle">
				{t`Entries waiting for your approval. Open one to read it, then approve it or request changes.`}
			</p>
			<div className="mt-6">
				{isLoading ? (
					<div className="flex items-center gap-2 text-sm text-kumo-subtle" role="status">
						<Loader size="sm" />
						<span>{t`Loading...`}</span>
					</div>
				) : error ? (
					<Banner
						variant="error"
						title={t`An error occurred`}
						description={error instanceof Error ? error.message : t`An error occurred`}
						role="alert"
					/>
				) : !data || data.required === 0 ? (
					<p className="rounded-xl border border-kumo-line bg-kumo-base px-4 py-6 text-sm text-kumo-subtle">
						{t`Reviews are off for this site, so nothing needs approving.`}
					</p>
				) : data.items.length === 0 ? (
					<div className="flex flex-col items-center gap-2 rounded-xl border border-kumo-line bg-kumo-base px-4 py-10 text-center">
						<SealCheck className="size-8 text-kumo-success" aria-hidden="true" />
						<p className="text-sm text-kumo-subtle">{t`Nothing is waiting for your review.`}</p>
					</div>
				) : (
					<ul className="divide-y divide-kumo-line overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
						{data.items.map((item) => {
							const collectionLabel =
								manifest?.collections[item.collection]?.labelSingular ??
								manifest?.collections[item.collection]?.label ??
								item.collection;
							const submitter = item.submittedBy?.name?.trim() || t`Someone`;
							const submittedAt = item.submittedAt
								? dateFormat.format(new Date(item.submittedAt))
								: "";
							return (
								<li key={`${item.collection}/${item.entryId}`}>
									<Link
										to="/content/$collection/$id"
										params={{ collection: item.collection, id: item.entryId }}
										search={item.locale ? { locale: item.locale } : {}}
										className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 no-underline hover:bg-kumo-tint focus-visible:bg-kumo-tint"
									>
										<span className="min-w-0 flex-1">
											<span className="block truncate font-medium text-kumo-default" dir="auto">
												{item.title}
											</span>
											<span className="flex items-center gap-1.5 text-xs text-kumo-subtle">
												{item.submittedBy ? <UserAvatar user={item.submittedBy} size={16} /> : null}
												{t`${collectionLabel} · submitted by ${submitter} · ${submittedAt}`}
											</span>
										</span>
										<span className="text-sm tabular-nums text-kumo-subtle">
											{plural(item.required, {
												one: `${item.approvals} of # approval`,
												other: `${item.approvals} of # approvals`,
											})}
										</span>
									</Link>
								</li>
							);
						})}
					</ul>
				)}
			</div>
		</div>
	);
}

export default ReviewQueue;
