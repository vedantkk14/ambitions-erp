import { MasterSelect, type MasterSelectProps } from "../components/masters/MasterSelect";

type Preset = Omit<MasterSelectProps, "masterKey">;

/**
 * Ready-made selects for the Client Enquiries form.
 * TODO(client-enquiries): use these when that page is built. Decide won/lost with the status
 * `stage` ("won" | "lost"), never its name.
 */
export const EnquiryStatusSelect = (p: Preset) => <MasterSelect masterKey="enquiry-statuses" {...p} />;
export const EnquirySectorSelect = (p: Preset) => <MasterSelect masterKey="enquiry-sectors" {...p} />;
export const ScopeOfWorkSelect = (p: Preset) => <MasterSelect masterKey="scopes-of-work" {...p} />;
export const JobTypeSelect = (p: Preset) => <MasterSelect masterKey="job-types" {...p} />;
