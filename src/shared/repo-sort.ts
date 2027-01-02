/** Sort orders of the Repositories page. */
export const REPO_SORTS = ["name", "stars-desc", "stars-asc", "updated"] as const;
export type RepoSort = (typeof REPO_SORTS)[number];
