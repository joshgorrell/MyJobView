import App from './App';
import { CustomerZipPrompt } from './components/Shared/CustomerZipPrompt';
import { FeedbackHost } from './components/Shared/FeedbackHost';
import { PortalProposalEngagement } from './components/Portal/PortalProposalEngagement';

export default function EmployeeApp() {
  return (
    <>
      <App />
      <FeedbackHost />
      <CustomerZipPrompt />
      <PortalProposalEngagement />
    </>
  );
}
