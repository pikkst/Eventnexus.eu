import { saveProjectDraft } from '../../../../lib/admin/project-draft-action';

export const prerender = false;
export const POST = saveProjectDraft(false);
