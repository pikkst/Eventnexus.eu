export const projectMessageTemplates = [
  {
    id: 'acknowledgment',
    label: 'Acknowledgment',
    subject: 'We received your project inquiry',
    body: 'Hello,\n\nThank you for telling us about your project. We’ll review your inquiry and get back to you about the next steps.\n\nEventNexus',
  },
  {
    id: 'clarification_request',
    label: 'Clarification request',
    subject: 'A few questions about your project',
    body: 'Hello,\n\nThanks for your inquiry. Before we suggest an approach, could you clarify the following?\n\n[Add your questions here.]\n\nEventNexus',
  },
  {
    id: 'proposal_sent',
    label: 'Proposal sent',
    subject: 'Your project proposal',
    body: 'Hello,\n\nHere is our proposal for your project: [add the proposal link]. Please let us know if you have any questions or would like to discuss the scope.\n\nEventNexus',
  },
  {
    id: 'status_update',
    label: 'Status update',
    subject: 'An update on your project',
    body: 'Hello,\n\nHere is where things stand: [add progress and next steps, including any decision needed].\n\nEventNexus',
  },
  {
    id: 'delivery_notification',
    label: 'Delivery notification',
    subject: 'Your project is ready for review',
    body: 'Hello,\n\nYour project is ready for review: [add what was delivered and how to access it]. Please let us know what you think.\n\nEventNexus',
  },
] as const;
