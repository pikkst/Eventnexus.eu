type Env = Record<string, string | undefined>;
const email = /^[^\s@<>]+@[^\s@<>]+$/u;

export function customerDraftsEnabled(env: Env) {
  return (
    env.EVENTNEXUS_PROJECT_MAIL_CLIENT_ENABLED === 'true' &&
    env.SUPABASE_MOCK_MODE !== 'true'
  );
}

export function previewCustomerDraftRecipient(
  env: Env,
  address?: string | null
) {
  return customerDraftsEnabled(env) &&
    address &&
    address.length <= 320 &&
    email.test(address)
    ? address
    : null;
}

/** Independently gated actual sending: never overlap the internal test switch. */
export function customerSendEnabled(env: Env) {
  return (
    customerDraftsEnabled(env) &&
    env.EVENTNEXUS_PROJECT_MAIL_SEND_ENABLED === 'true' &&
    env.EVENTNEXUS_PROJECT_MAIL_TEST_ENABLED !== 'true'
  );
}
