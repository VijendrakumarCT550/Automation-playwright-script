// Shared by spec 44 (creates these users) and spec 45 (maps them, by default
// ONLY these - see spec 45's own comment for why). Keeping the list in one
// place means the two specs can never drift out of sync with each other.
module.exports = [
  { prefix: 'EECR', role: 'Execution Engineer', userType: 'AGEL' },
  { prefix: 'QICR', role: 'Quality Inspector', userType: 'AGEL' },
  { prefix: 'ELCR', role: 'Execution Lead', userType: 'AGEL' },
  { prefix: 'QLCR', role: 'Quality Lead', userType: 'AGEL' },
  { prefix: 'PMCR', role: 'Project Manager', userType: 'AGEL' },
  { prefix: 'PADCR', role: 'Plot Admin', userType: 'AGEL' },
  { prefix: 'SADCR', role: 'Site Admin', userType: 'AGEL' },
  { prefix: 'CADCR', role: 'Cluster Admin', userType: 'AGEL' },
  { prefix: 'ADMCR', role: 'Admin', userType: 'AGEL' },
  { prefix: 'CICR', role: 'Contractor Incharge', userType: 'VENDOR' },
  { prefix: 'CMCR', role: 'Contractor Manager', userType: 'VENDOR' },
];
