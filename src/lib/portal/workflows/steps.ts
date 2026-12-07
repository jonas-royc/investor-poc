// The step definitions of the two account-setup workflows, ported from vault-repo
// packages/common/src/features/workflows/account-setup/implementations/{royc,isquared-aut}/steps (step ids, the
// meaningful fields of each step's schema; exotic sub-variants simplified). Client-safe.
import {
  CONTROLLING_PERSON_ROLES,
  COUNTRIES,
  ELECTIVE_CRITERIA,
  FINANCIAL_INTERMEDIARY_CATEGORIES,
  PEP_RELATIONS,
  PROFESSIONAL_SCREENING_CRITERIA,
  ROYC_INVESTOR_CATEGORIES,
  SOURCES_OF_WEALTH,
  type FieldSpec,
  type StepSpec,
} from "./fields";
import type { WorkflowKey } from "../types";

export const ACCOUNT_TYPE_STEP_ID = "account-type";

// ---------------------------------------------------------------------------------------------------------------
// Reusable field sets
// ---------------------------------------------------------------------------------------------------------------

const JOINT = [{ field: "$accountType", eq: "joint" }];

const ACCOUNT_TYPE_FIELDS = (workflow: WorkflowKey): FieldSpec[] => [
  {
    key: "accountType",
    label: "Who will invest through this account?",
    type: "radio",
    required: true,
    options: [
      { value: "individual", label: "Individual", hint: "One natural person investing in their own name" },
      { value: "joint", label: "Joint", hint: "Two natural persons holding the account together" },
      { value: "entity", label: "Legal entity", hint: workflow === "royc" ? "Company, partnership, trust or foundation, financial intermediary" : "Company, trust, partnership, government body, association or co-operative" },
    ],
  },
  {
    key: "entityType",
    label: "Type of entity",
    type: "select",
    required: true,
    when: [{ field: "accountType", eq: "entity" }],
    options:
      workflow === "royc"
        ? [
            { value: "company", label: "Private / limited liability company" },
            { value: "partnership", label: "Partnership" },
            { value: "trust", label: "Trust" },
            { value: "foundation", label: "Foundation" },
            { value: "pension_fund", label: "Pension fund" },
            { value: "financial_intermediary", label: "Financial intermediary" },
            { value: "other", label: "Other" },
          ]
        : [
            { value: "company", label: "Company" },
            { value: "trust", label: "Trust (incl. superannuation fund)" },
            { value: "partnership", label: "Partnership" },
            { value: "government_body", label: "Government body" },
            { value: "foundation", label: "Foundation" },
            { value: "pension_fund", label: "Pension fund" },
            { value: "other", label: "Association or registered co-operative" },
          ],
  },
  { key: "entityTypeDetails", label: "Describe the entity type", type: "text", required: true, when: [{ field: "accountType", eq: "entity" }, { field: "entityType", eq: "other" }] },
  { key: "name", label: "Account name (optional)", type: "text", maxLength: 100, hint: "How the account is shown in the portal. Defaults to the holder's name.", placeholder: "e.g. Long-term private markets" },
];

const PERSON_FIELDS: FieldSpec[] = [
  { key: "firstName", label: "First name(s)", type: "text", required: true, half: true, prefill: true },
  { key: "lastName", label: "Last name", type: "text", required: true, half: true, prefill: true },
  { key: "dateOfBirth", label: "Date of birth", type: "date", required: true, half: true, prefill: true },
  { key: "placeOfBirth", label: "Place of birth", type: "text", half: true, prefill: true },
  { key: "nationality", label: "Nationality", type: "country", required: true, half: true, prefill: true },
  { key: "countryOfBirth", label: "Country of birth", type: "country", half: true, prefill: true },
  { key: "address", label: "Residential address", type: "text", required: true, placeholder: "Street, postcode and city", prefill: true },
  { key: "residenceCountry", label: "Country of residence", type: "country", required: true, half: true, prefill: true },
  { key: "occupation", label: "Occupation", type: "text", half: true },
  { key: "email", label: "Email", type: "email", required: true, half: true },
  { key: "phone", label: "Phone", type: "phone", required: true, half: true },
  { key: "idType", label: "Identity document", type: "select", half: true, options: [
    { value: "passport", label: "Passport" },
    { value: "national_id", label: "National ID card" },
    { value: "drivers_license", label: "Driving licence" },
  ], prefill: true },
  { key: "idNumber", label: "Document number", type: "text", half: true, prefill: true },
  { key: "idExpiry", label: "Document expiry date", type: "date", half: true, prefill: true },
];

const JOINT_HOLDER_FIELDS: FieldSpec[] = [
  { key: "jointHolderName", label: "Joint holder — full name", type: "text", required: true, when: JOINT, prefill: true },
  { key: "jointHolderDateOfBirth", label: "Joint holder — date of birth", type: "date", required: true, half: true, when: JOINT, prefill: true },
  { key: "jointHolderNationality", label: "Joint holder — nationality", type: "country", required: true, half: true, when: JOINT, prefill: true },
  { key: "jointHolderEmail", label: "Joint holder — email", type: "email", half: true, when: JOINT },
  { key: "jointHolderIdNumber", label: "Joint holder — passport / ID number", type: "text", half: true, when: JOINT, prefill: true },
  { key: "jointHolderIdExpiry", label: "Joint holder — ID expiry date", type: "date", half: true, when: JOINT, prefill: true },
];

const PEP_FIELDS = (subject: "you" | "entity" | "trustee"): FieldSpec[] => [
  {
    key: "isPep",
    label:
      subject === "you"
        ? "Are you (or a joint holder), a family member or a close associate a politically exposed person (PEP)?"
        : subject === "entity"
          ? "Is any director, beneficial owner, controlling person or signatory of the entity — or a family member or close associate of one — a politically exposed person (PEP)?"
          : "Is the trustee (or a director / beneficial owner of a corporate trustee), a family member or a close associate a politically exposed person?",
    type: "yesno",
    required: true,
    hint: "A PEP holds or held in the last 12 months a prominent public function: head of state or government, minister, member of parliament, judge of a supreme court, ambassador, senior officer of the armed forces, board member of a state-owned enterprise …",
  },
  { key: "pepRelation", label: "Relation to the PEP", type: "radio", required: true, options: PEP_RELATIONS, when: [{ field: "isPep", truthy: true }] },
  { key: "pepName", label: "Name of the politically exposed person", type: "text", required: true, half: true, when: [{ field: "isPep", truthy: true }, { field: "pepRelation", ne: "self" }] },
  { key: "pepPosition", label: "Public function and country", type: "text", half: true, required: true, when: [{ field: "isPep", truthy: true }], placeholder: "e.g. Member of the regional council, Denmark" },
  { key: "details", label: "Details (period, role, relationship)", type: "textarea", when: [{ field: "isPep", truthy: true }] },
];

const SOURCE_OF_WEALTH_FIELDS = (entity: boolean): FieldSpec[] => [
  {
    key: "sources",
    label: entity ? "How did the entity build up its assets?" : "How did you build up your wealth?",
    type: "checkboxes",
    required: true,
    minSelected: 1,
    options: entity ? SOURCES_OF_WEALTH.filter((o) => !["employment_income", "inheritance", "savings"].includes(o.value)) : SOURCES_OF_WEALTH.filter((o) => !["equity_capital", "corporate_dividends"].includes(o.value)),
    prefill: true,
  },
  { key: "description", label: "Explain in your own words", type: "textarea", required: true, minLength: 20, maxLength: 2000, hint: "Origin of the wealth, roughly when and how much — the GP's AML team reads this. Supporting evidence is uploaded below.", prefill: true },
  { key: "sourceOfFunds", label: "Source of the funds for this investment", type: "text", placeholder: "e.g. cash held at Nordhavn Private Bank from the 2024 share sale", prefill: true },
];

const REMITTANCE_FIELDS: FieldSpec[] = [
  { key: "bankName", label: "Bank name", type: "text", required: true, half: true, prefill: true },
  { key: "bic", label: "BIC / SWIFT", type: "text", half: true, prefill: true },
  { key: "iban", label: "IBAN", type: "iban", required: true, prefill: true },
  { key: "accountHolder", label: "Account holder", type: "text", required: true, half: true, hint: "Must be the investor itself — third-party accounts are not accepted.", prefill: true },
  { key: "currency", label: "Account currency", type: "select", half: true, options: ["EUR", "USD", "GBP", "CHF", "SEK", "DKK", "NOK"].map((c) => ({ value: c, label: c })), prefill: true },
];

const TAX_RESIDENCY_FIELDS = (subject: string): FieldSpec[] => [
  {
    key: "residencies",
    label: `Countries where ${subject} tax resident`,
    type: "list",
    required: true,
    min: 1,
    max: 3,
    itemLabel: "tax residency",
    item: [
      { key: "country", label: "Country", type: "country", required: true, half: true },
      { key: "tin", label: "Tax identification number (TIN)", type: "text", half: true },
      { key: "noTinReason", label: "No TIN? Reason", type: "text", placeholder: "e.g. the country does not issue TINs" },
    ],
    prefill: true,
  },
];

const PERSON_LIST_ITEM: FieldSpec[] = [
  { key: "name", label: "Full name", type: "text", required: true, half: true },
  { key: "dateOfBirth", label: "Date of birth", type: "date", half: true },
  { key: "nationality", label: "Nationality", type: "country", half: true },
  { key: "country", label: "Country of residence", type: "country", half: true },
];

const UBO_FIELDS = (yesNoKey = true): FieldSpec[] => [
  ...(yesNoKey
    ? [
        {
          key: "hasBeneficialOwners",
          label: "Does any natural person own or control, directly or indirectly, more than 25% of the entity?",
          type: "yesno",
          required: true,
          prefill: true,
        } as FieldSpec,
      ]
    : []),
  {
    key: "owners",
    label: "Beneficial owners",
    type: "list",
    required: true,
    min: 1,
    max: 6,
    itemLabel: "beneficial owner",
    when: yesNoKey ? [{ field: "hasBeneficialOwners", truthy: true }] : undefined,
    item: [...PERSON_LIST_ITEM, { key: "pct", label: "Ownership %", type: "percent", required: true, half: true }],
    prefill: true,
  },
  ...(yesNoKey
    ? [
        {
          key: "seniorManagingOfficers",
          label: "Senior managing officials (appointed in place of beneficial owners)",
          type: "list",
          required: true,
          min: 1,
          max: 6,
          itemLabel: "senior managing official",
          when: [{ field: "hasBeneficialOwners", falsy: true }],
          item: [...PERSON_LIST_ITEM, { key: "role", label: "Position", type: "text", half: true }],
        } as FieldSpec,
      ]
    : []),
];

const DIRECTOR_FIELDS: FieldSpec[] = [
  {
    key: "directors",
    label: "Directors",
    type: "list",
    required: true,
    min: 1,
    max: 10,
    itemLabel: "director",
    item: [...PERSON_LIST_ITEM, { key: "role", label: "Position", type: "text", half: true, placeholder: "e.g. Chair, Managing director" }],
    prefill: true,
  },
];

const SIGNATORY_FIELDS: FieldSpec[] = [
  {
    key: "signatories",
    label: "Authorised signatories",
    type: "list",
    required: true,
    min: 1,
    max: 8,
    itemLabel: "signatory",
    item: [
      { key: "name", label: "Full name", type: "text", required: true, half: true },
      { key: "title", label: "Title", type: "text", half: true },
      { key: "email", label: "Email", type: "email", half: true },
      { key: "signingRule", label: "Signing rule", type: "select", half: true, options: [
        { value: "sole", label: "Signs alone" },
        { value: "joint", label: "Signs jointly with another signatory" },
      ] },
    ],
    prefill: true,
  },
];

const CONTROLLING_PERSONS_FIELDS: FieldSpec[] = [
  {
    key: "persons",
    label: "Controlling persons (CRS)",
    type: "list",
    required: true,
    min: 1,
    max: 6,
    itemLabel: "controlling person",
    hint: "The natural persons who exercise control over the entity — for a trust: the settlor, trustees, protector and beneficiaries.",
    item: [
      { key: "name", label: "Full name", type: "text", required: true, half: true },
      { key: "role", label: "Role", type: "select", required: true, half: true, options: CONTROLLING_PERSON_ROLES },
      { key: "dateOfBirth", label: "Date of birth", type: "date", half: true },
      { key: "country", label: "Country of tax residence", type: "country", half: true },
      { key: "tin", label: "TIN", type: "text", half: true },
    ],
    prefill: true,
  },
];

const ENTITY_IDENTITY_FIELDS: FieldSpec[] = [
  { key: "legalName", label: "Registered name", type: "text", required: true, prefill: true },
  { key: "registrationNumber", label: "Registration / organisation number", type: "text", required: true, half: true, prefill: true },
  { key: "incorporationCountry", label: "Country of registration", type: "country", required: true, half: true, prefill: true },
  { key: "registrationAuthority", label: "Registration authority", type: "text", half: true, placeholder: "e.g. Bolagsverket", prefill: true },
  { key: "dateOfIncorporation", label: "Date of incorporation", type: "date", half: true, prefill: true },
  { key: "registeredAddress", label: "Registered address", type: "text", required: true, prefill: true },
  { key: "principalPlaceOfBusiness", label: "Principal place of business (if different)", type: "text", prefill: true },
  { key: "lei", label: "LEI (if any)", type: "text", half: true, prefill: true },
  { key: "businessActivity", label: "Nature of business", type: "text", half: true, prefill: true },
];

const SUMMARY_FIELDS: FieldSpec[] = [
  { key: "declarationAccurate", label: "I confirm that the information given is complete and accurate, and I will inform Nordhavn Private Bank of any change.", type: "confirm", required: true },
  { key: "declarationOwnFunds", label: "I confirm that the investment is made with the investor's own funds, which do not originate from criminal activity.", type: "confirm", required: true },
  { key: "consentDataSharing", label: "I consent to Nordhavn Private Bank sharing this information and the documents with the fund manager for KYC/AML review.", type: "confirm", required: true },
];

// ---------------------------------------------------------------------------------------------------------------
// Step specs
// ---------------------------------------------------------------------------------------------------------------

const s = (spec: StepSpec) => spec;

function commonSteps(workflow: WorkflowKey): StepSpec[] {
  return [
    s({ id: ACCOUNT_TYPE_STEP_ID, title: "Account type", description: "Who the account is for. The answer decides which steps follow.", group: "Account", fields: ACCOUNT_TYPE_FIELDS(workflow) }),
    s({
      id: "individual-account-holder-details",
      title: "Account holder details",
      description: "Personal details as shown on your passport or ID card.",
      group: "Account holder",
      fields: [...PERSON_FIELDS, ...JOINT_HOLDER_FIELDS],
      documents: ["identity", "proof_of_address"],
    }),
    s({ id: "individual-pep-status", title: "PEP status", description: "Politically exposed persons need enhanced due diligence.", group: "Compliance", fields: PEP_FIELDS("you") }),
    s({ id: "individual-fund-remittance", title: "Bank account", description: "Where subscriptions are paid from and distributions are paid to.", group: "Payments", fields: REMITTANCE_FIELDS, documents: ["bank_statement"] }),
    s({ id: "individual-tax-residency", title: "Tax residency", description: "CRS: every country where you are resident for tax purposes.", group: "Tax", fields: TAX_RESIDENCY_FIELDS("you are"), documents: ["tax_form"] }),
    s({ id: "individual-summary", title: "Review & submit", description: "Check your answers and documents, confirm, and submit to the fund manager.", group: "Review", kind: "summary", fields: SUMMARY_FIELDS }),
    s({ id: "legal-entity-pep-status", title: "PEP status", description: "Politically exposed persons connected with the entity.", group: "Compliance", fields: PEP_FIELDS("entity") }),
    s({ id: "legal-entity-beneficial-owners", title: "Beneficial owners", description: "Natural persons owning or controlling more than 25%.", group: "Ownership & control", fields: UBO_FIELDS(), documents: ["shareholder_register", "ubo_identity"] }),
    s({ id: "legal-entity-fund-remittance", title: "Bank account", description: "The entity's own account for subscriptions and distributions.", group: "Payments", fields: REMITTANCE_FIELDS, documents: ["bank_statement"] }),
    s({ id: "legal-entity-tax-residency", title: "Tax residency", description: "CRS: the entity's countries of tax residence.", group: "Tax", fields: TAX_RESIDENCY_FIELDS("the entity is"), documents: ["tax_form"] }),
    s({ id: "legal-entity-controlling-persons", title: "Controlling persons", description: "Required by CRS for passive entities and certain investment entities.", group: "Ownership & control", fields: CONTROLLING_PERSONS_FIELDS }),
    s({ id: "legal-entity-summary", title: "Review & submit", description: "Check the answers and documents, confirm, and submit to the fund manager.", group: "Review", kind: "summary", fields: SUMMARY_FIELDS }),
  ];
}

const ROYC_STEPS: StepSpec[] = [
  ...commonSteps("royc"),
  s({
    id: "individual-investor-category",
    title: "Investor category",
    description: "ROYC funds are reserved for professional and well-informed investors.",
    group: "Compliance",
    fields: [
      { key: "category", label: "Which category describes you?", type: "radio", required: true, options: ROYC_INVESTOR_CATEGORIES.filter((o) => ["professional-investor-upon-request", "well-informed-investor", "other-institutional-investor"].includes(o.value)) },
      { key: "electiveCriteria", label: "Which criteria do you meet?", type: "checkboxes", required: true, minSelected: 2, options: ELECTIVE_CRITERIA, when: [{ field: "category", eq: "professional-investor-upon-request" }] },
      { key: "acceptsRisks", label: "I confirm in writing that I am a well-informed investor and accept the risks of investing in the fund", type: "confirm", required: true, when: [{ field: "category", eq: "well-informed-investor" }] },
    ],
  }),
  s({
    id: "individual-source-of-wealth",
    title: "Source of wealth",
    description: "How the wealth you invest was built up.",
    group: "Compliance",
    fields: SOURCE_OF_WEALTH_FIELDS(false),
    documents: ["source_of_wealth"],
  }),
  s({
    id: "individual-us-tax-status",
    title: "US tax status",
    description: "FATCA: whether you are a US person for tax purposes.",
    group: "Tax",
    fields: [
      { key: "usPerson", label: "Are you a US citizen or resident for US tax purposes (incl. green card holders)?", type: "yesno", required: true, prefill: true },
      { key: "usTin", label: "US taxpayer identification number (SSN / ITIN)", type: "text", required: true, when: [{ field: "usPerson", truthy: true }], prefill: true },
    ],
    documents: ["tax_form"],
  }),
  s({
    id: "legal-entity-financial-intermediary-category",
    title: "Intermediary category",
    description: "How the financial intermediary invests and on whose behalf.",
    group: "Entity",
    fields: [{ key: "category", label: "Category", type: "radio", required: true, options: FINANCIAL_INTERMEDIARY_CATEGORIES }],
  }),
  s({
    id: "legal-entity-investor-category",
    title: "Investor category",
    description: "The entity's professional investor category.",
    group: "Compliance",
    fields: [{ key: "category", label: "Which category describes the entity?", type: "radio", required: true, options: ROYC_INVESTOR_CATEGORIES }],
  }),
  s({ id: "legal-entity-entity-details", title: "Entity details", description: "As printed on the register extract.", group: "Entity", fields: ENTITY_IDENTITY_FIELDS, documents: ["incorporation", "constitution", "trust_instrument"] }),
  s({ id: "legal-entity-intermediary-details", title: "Intermediary details", description: "The intermediary's registration and regulator.", group: "Entity", fields: [...ENTITY_IDENTITY_FIELDS, { key: "regulatorName", label: "Regulator", type: "text", half: true, required: true, placeholder: "e.g. Finansinspektionen" }, { key: "licenceNumber", label: "Licence number", type: "text", half: true }], documents: ["incorporation", "aml_letter"] }),
  s({ id: "legal-entity-source-of-wealth", title: "Source of wealth", description: "How the entity's assets were built up.", group: "Compliance", fields: SOURCE_OF_WEALTH_FIELDS(true), documents: ["source_of_wealth"] }),
  s({
    id: "legal-entity-us-tax-status",
    title: "US tax status",
    description: "FATCA classification of the entity (as on its W-8BEN-E).",
    group: "Tax",
    fields: [
      { key: "usPerson", label: "Is the entity a specified US person?", type: "yesno", required: true, prefill: true },
      { key: "usTin", label: "US TIN (EIN)", type: "text", required: true, when: [{ field: "usPerson", truthy: true }], prefill: true },
      {
        key: "fatcaStatus",
        label: "FATCA status",
        type: "select",
        required: true,
        when: [{ field: "usPerson", falsy: true }],
        options: [
          { value: "activeNffe", label: "Active NFFE" },
          { value: "passiveNffe", label: "Passive NFFE" },
          { value: "participatingFfi", label: "Participating FFI" },
          { value: "registeredDeemedCompliantFfi", label: "Registered deemed-compliant FFI" },
          { value: "luxembourgOrPartnerJurisdictionFi", label: "Reporting Model 1 FFI (partner jurisdiction)" },
          { value: "exemptBeneficialOwner", label: "Exempt beneficial owner" },
          { value: "other", label: "Other" },
        ],
        prefill: true,
      },
      { key: "giin", label: "GIIN", type: "text", required: true, when: [{ field: "fatcaStatus", in: ["participatingFfi", "registeredDeemedCompliantFfi", "luxembourgOrPartnerJurisdictionFi"] }], prefill: true },
      { key: "fatcaDetails", label: "Describe the FATCA status", type: "text", required: true, when: [{ field: "fatcaStatus", eq: "other" }] },
    ],
    documents: ["tax_form"],
  }),
  s({
    id: "legal-entity-crs-classification",
    title: "CRS classification",
    description: "Common Reporting Standard entity classification.",
    group: "Tax",
    fields: [
      {
        key: "crsEntityType",
        label: "CRS entity type",
        type: "radio",
        required: true,
        options: [
          { value: "financialInstitution", label: "Financial institution" },
          { value: "activeNonFinancialInstitution", label: "Active non-financial entity (active NFE)" },
          { value: "passiveNonFinancialInstitution", label: "Passive non-financial entity (passive NFE)", hint: "Mostly passive income (dividends, interest, rent) — e.g. a holding company or private trust" },
        ],
        prefill: true,
      },
      {
        key: "fiCategory",
        label: "Financial institution category",
        type: "select",
        required: true,
        when: [{ field: "crsEntityType", eq: "financialInstitution" }],
        options: [
          { value: "investmentEntity", label: "Investment entity" },
          { value: "depositoryCustodialOrSpecifiedInsuranceCompany", label: "Depository, custodial institution or specified insurance company" },
        ],
      },
      {
        key: "investmentEntityType",
        label: "Investment entity type",
        type: "select",
        required: true,
        when: [{ field: "crsEntityType", eq: "financialInstitution" }, { field: "fiCategory", eq: "investmentEntity" }],
        options: [
          { value: "nonParticipatingJurisdictionManagedByFi", label: "Located in a non-participating jurisdiction and managed by another FI" },
          { value: "other", label: "Other investment entity" },
        ],
      },
      {
        key: "activeNfeType",
        label: "Active NFE type",
        type: "select",
        required: true,
        when: [{ field: "crsEntityType", eq: "activeNonFinancialInstitution" }],
        options: [
          { value: "regularlyTradedCorporation", label: "Corporation regularly traded on a securities market" },
          { value: "relatedEntityOfRegularlyTradedCorporation", label: "Related entity of a regularly traded corporation" },
          { value: "governmentEntityOrCentralBank", label: "Government entity or central bank" },
          { value: "internationalOrganization", label: "International organisation" },
          { value: "other", label: "Other active NFE (e.g. operating business)" },
        ],
      },
      { key: "securitiesMarket", label: "Securities market", type: "text", required: true, when: [{ field: "activeNfeType", eq: "regularlyTradedCorporation" }] },
      { key: "associatedCompany", label: "Name of the regularly traded corporation", type: "text", required: true, when: [{ field: "activeNfeType", eq: "relatedEntityOfRegularlyTradedCorporation" }] },
    ],
  }),
];

const ISQ_TRUSTEE_ENTITY_PREFIX = "legal-entity-trust-entity-trustee-";

const COMPANY_AML_FIELDS = (prefix = ""): FieldSpec[] => [
  { key: "isAustralianCompany", label: `Is the ${prefix}company registered in Australia?`, type: "yesno", required: true },
  {
    key: "companyStructureType",
    label: "Company structure",
    type: "radio",
    required: true,
    options: [
      { value: "proprietary", label: "Proprietary / private company" },
      { value: "public", label: "Public company" },
      { value: "other", label: "Other", hint: "Foreign companies only" },
    ],
  },
  { key: "regulated", label: "Is the company regulated by a financial services regulator?", type: "yesno", required: true },
  { key: "regulatorName", label: "Regulator", type: "text", required: true, half: true, when: [{ field: "regulated", truthy: true }] },
  { key: "licenceNumber", label: "Licence number", type: "text", half: true, when: [{ field: "regulated", truthy: true }] },
  { key: "listed", label: "Is the company listed on a stock exchange?", type: "yesno", required: true },
  { key: "listedExchange", label: "Exchange", type: "text", required: true, half: true, when: [{ field: "listed", truthy: true }] },
];

const ISQ_STEPS: StepSpec[] = [
  ...commonSteps("isquared-aut"),
  s({
    id: "individual-us-tax-status",
    title: "US tax status",
    description: "FATCA: whether you are a US person for tax purposes.",
    group: "Tax",
    fields: [
      { key: "usPerson", label: "Are you a US citizen or resident for US tax purposes?", type: "yesno", required: true, prefill: true },
      { key: "usTin", label: "US taxpayer identification number", type: "text", required: true, when: [{ field: "usPerson", truthy: true }], prefill: true },
    ],
    documents: ["tax_form"],
  }),
  s({
    id: "individual-professional-screening",
    title: "Wholesale investor test",
    description: "iSquared funds are offered to wholesale clients only (Corporations Act s 761G / 761GA).",
    group: "Compliance",
    fields: [{ key: "criteria", label: "Which of these apply to you?", type: "checkboxes", required: true, minSelected: 1, options: PROFESSIONAL_SCREENING_CRITERIA }],
    documents: ["accountant_certificate"],
  }),
  s({
    id: "legal-entity-details",
    title: "Entity details",
    description: "Identity of the entity as registered.",
    group: "Entity",
    fields: [
      ...ENTITY_IDENTITY_FIELDS,
      { key: "actsInNonPersonalCapacity", label: "Does the entity invest on behalf of someone else (as trustee, custodian, nominee, general partner…)?", type: "yesno", required: true },
      {
        key: "capacityType",
        label: "Capacity",
        type: "select",
        required: true,
        when: [{ field: "actsInNonPersonalCapacity", truthy: true }],
        options: [
          { value: "trustee", label: "Trustee" },
          { value: "responsibleEntity", label: "Responsible entity" },
          { value: "custodian", label: "Custodian" },
          { value: "subCustodian", label: "Sub-custodian" },
          { value: "nominee", label: "Nominee" },
          { value: "generalPartner", label: "General partner" },
          { value: "other", label: "Other" },
        ],
      },
    ],
    documents: ["incorporation", "constitution", "trust_instrument"],
  }),
  s({
    id: "legal-entity-underlying-investor-details",
    title: "Underlying investor",
    description: "The person or entity the account invests for.",
    group: "Entity",
    fields: [
      { key: "underlyingInvestorName", label: "Name of the underlying investor", type: "text", required: true },
      { key: "underlyingInvestorType", label: "Type", type: "radio", required: true, half: true, options: [{ value: "individual", label: "Individual" }, { value: "entity", label: "Entity" }] },
      { key: "underlyingInvestorCountry", label: "Country", type: "country", required: true, half: true },
    ],
  }),
  s({
    id: "legal-entity-aml",
    title: "AML information",
    description: "Regulatory status and structure — decides which ownership steps follow.",
    group: "Entity",
    fields: [
      ...COMPANY_AML_FIELDS().map((f) => ({ ...f, when: [{ field: "$entityType", eq: "company" }, ...(f.when ?? [])] })),
      {
        key: "trustType",
        label: "Type of trust",
        type: "radio",
        required: true,
        when: [{ field: "$entityType", in: ["trust", "foundation", "pension_fund"] }],
        options: [
          { value: "registeredAustralianScheme", label: "Registered managed investment scheme" },
          { value: "regulatedTrust", label: "Regulated trust (e.g. a regulated superannuation fund)" },
          { value: "governmentSuperannuationFund", label: "Government superannuation fund" },
          { value: "otherTrustType", label: "Other trust (family, discretionary, unit trust…)" },
        ],
      },
      { key: "regulatorName", label: "Regulator", type: "text", required: true, when: [{ field: "trustType", eq: "regulatedTrust" }] },
      { key: "purposeOfTrust", label: "Purpose of the trust", type: "text", required: true, when: [{ field: "$entityType", in: ["trust", "foundation", "pension_fund"] }], prefill: true },
      { key: "settlorName", label: "Settlor", type: "text", required: true, half: true, when: [{ field: "trustType", eq: "otherTrustType" }], prefill: true },
      {
        key: "trusteeType",
        label: "Who acts as trustee?",
        type: "radio",
        required: true,
        when: [{ field: "$entityType", in: ["trust", "foundation", "pension_fund"] }],
        options: [
          { value: "individual", label: "An individual trustee" },
          { value: "entity", label: "A corporate trustee" },
        ],
        prefill: true,
      },
      { key: "regulated", label: "Is the partnership regulated?", type: "yesno", required: true, when: [{ field: "$entityType", eq: "partnership" }] },
      { key: "regulatorName", label: "Regulator", type: "text", required: true, when: [{ field: "$entityType", eq: "partnership" }, { field: "regulated", truthy: true }] },
      { key: "governmentBodyType", label: "Level of government", type: "radio", required: true, when: [{ field: "$entityType", eq: "government_body" }], options: [{ value: "national", label: "National / federal" }, { value: "state", label: "State or regional" }, { value: "foreign", label: "Foreign government body" }] },
      { key: "chairName", label: "Chair", type: "text", required: true, half: true, when: [{ field: "$entityType", eq: "other" }] },
      { key: "secretaryName", label: "Secretary", type: "text", required: true, half: true, when: [{ field: "$entityType", eq: "other" }] },
      { key: "treasurerName", label: "Treasurer", type: "text", half: true, when: [{ field: "$entityType", eq: "other" }] },
      { key: "natureOfBusiness", label: "Nature of business or activities", type: "text", required: true, prefill: true },
      { key: "sourceOfFunds", label: "Source of the funds for this investment", type: "text", required: true, prefill: true },
    ],
  }),
  s({ id: "legal-entity-trust-other-beneficiaries", title: "Trust beneficiaries", description: "Beneficiaries of the trust, by name or by class.", group: "Ownership & control", fields: [
    { key: "beneficiaryClass", label: "Class of beneficiaries (if not named)", type: "text", placeholder: "e.g. the settlor's descendants", prefill: true },
    { key: "beneficiaries", label: "Named beneficiaries", type: "list", max: 10, itemLabel: "beneficiary", item: PERSON_LIST_ITEM, prefill: true },
  ], documents: ["trust_instrument"] }),
  s({ id: "legal-entity-company-directors", title: "Directors", description: "Every director of the company.", group: "Ownership & control", fields: DIRECTOR_FIELDS, documents: ["incorporation"] }),
  s({ id: "legal-entity-authorised-signatories", title: "Authorised signatories", description: "Who may sign for the company.", group: "Ownership & control", fields: SIGNATORY_FIELDS, documents: ["signatory_list"] }),
  s({
    id: "legal-entity-us-tax-status",
    title: "US tax status",
    description: "FATCA classification of the entity (as on its W-8BEN-E).",
    group: "Tax",
    fields: [
      { key: "usPerson", label: "Is the entity a US person?", type: "yesno", required: true, prefill: true },
      { key: "usTin", label: "US TIN (EIN)", type: "text", required: true, when: [{ field: "usPerson", truthy: true }], prefill: true },
      { key: "fatcaStatus", label: "FATCA status", type: "select", required: true, when: [{ field: "usPerson", falsy: true }], options: [
        { value: "activeNffe", label: "Active NFFE" },
        { value: "passiveNffe", label: "Passive NFFE" },
        { value: "participatingFfi", label: "Participating FFI" },
        { value: "exemptBeneficialOwner", label: "Exempt beneficial owner" },
        { value: "other", label: "Other" },
      ], prefill: true },
      { key: "giin", label: "GIIN", type: "text", required: true, when: [{ field: "fatcaStatus", eq: "participatingFfi" }], prefill: true },
    ],
    documents: ["tax_form"],
  }),
  s({
    id: "legal-entity-crs-classification",
    title: "CRS classification",
    description: "Common Reporting Standard entity classification.",
    group: "Tax",
    fields: [
      { key: "crsEntityType", label: "CRS entity type", type: "radio", required: true, options: [
        { value: "financialInstitution", label: "Financial institution" },
        { value: "activeNonFinancialInstitution", label: "Active non-financial entity (active NFE)" },
        { value: "passiveNonFinancialInstitution", label: "Passive non-financial entity (passive NFE)" },
      ], prefill: true },
      { key: "isInvestmentEntityInNonParticipatingJurisdiction", label: "Is it an investment entity in a non-participating jurisdiction, managed by another financial institution?", type: "yesno", required: true, when: [{ field: "crsEntityType", eq: "financialInstitution" }] },
      { key: "activeNfeType", label: "Active NFE type", type: "select", required: true, when: [{ field: "crsEntityType", eq: "activeNonFinancialInstitution" }], options: [
        { value: "regularlyTradedCorporation", label: "Corporation regularly traded on a securities market" },
        { value: "governmentEntityOrCentralBank", label: "Government entity or central bank" },
        { value: "other", label: "Other active NFE (operating business)" },
      ] },
    ],
  }),
  s({
    id: "legal-entity-professional-screening",
    title: "Wholesale investor test",
    description: "iSquared funds are offered to wholesale clients only.",
    group: "Compliance",
    fields: [{ key: "criteria", label: "Which of these apply to the entity?", type: "checkboxes", required: true, minSelected: 1, options: PROFESSIONAL_SCREENING_CRITERIA }],
    documents: ["accountant_certificate"],
  }),
  // Individual trustee sub-flow
  s({ id: "legal-entity-trust-individual-trustee-details", title: "Trustee details", description: "The individual acting as trustee.", group: "Trustee", fields: PERSON_FIELDS.filter((f) => !["occupation"].includes(f.key)), documents: ["identity"] }),
  s({ id: "legal-entity-trust-individual-trustee-pep-status", title: "Trustee PEP status", description: "Whether the trustee is politically exposed.", group: "Trustee", fields: PEP_FIELDS("trustee") }),
  s({ id: "legal-entity-trust-individual-trustee-tax-residency", title: "Trustee tax residency", description: "The trustee's countries of tax residence.", group: "Trustee", fields: TAX_RESIDENCY_FIELDS("the trustee is") }),
  // Corporate trustee sub-flow (replicates the primary company path on the trustee's own answers)
  s({ id: `${ISQ_TRUSTEE_ENTITY_PREFIX}details`, title: "Corporate trustee", description: "The company acting as trustee.", group: "Trustee", fields: ENTITY_IDENTITY_FIELDS.filter((f) => !["lei"].includes(f.key)) }),
  s({ id: `${ISQ_TRUSTEE_ENTITY_PREFIX}aml`, title: "Trustee AML information", description: "The corporate trustee's regulatory status and structure.", group: "Trustee", fields: COMPANY_AML_FIELDS("trustee ") }),
  s({ id: `${ISQ_TRUSTEE_ENTITY_PREFIX}company-directors`, title: "Trustee directors", description: "Directors of the corporate trustee.", group: "Trustee", fields: DIRECTOR_FIELDS }),
  s({ id: `${ISQ_TRUSTEE_ENTITY_PREFIX}beneficial-owners`, title: "Trustee beneficial owners", description: "Owners of more than 25% of the corporate trustee.", group: "Trustee", fields: UBO_FIELDS(false) }),
  s({ id: `${ISQ_TRUSTEE_ENTITY_PREFIX}authorised-signatories`, title: "Trustee signatories", description: "Who may sign for the corporate trustee.", group: "Trustee", fields: SIGNATORY_FIELDS }),
  s({ id: `${ISQ_TRUSTEE_ENTITY_PREFIX}pep-status`, title: "Trustee PEP status", description: "PEPs connected with the corporate trustee.", group: "Trustee", fields: PEP_FIELDS("trustee") }),
  s({ id: `${ISQ_TRUSTEE_ENTITY_PREFIX}tax-residency`, title: "Trustee tax residency", description: "The corporate trustee's countries of tax residence.", group: "Trustee", fields: TAX_RESIDENCY_FIELDS("the trustee is") }),
];

export const STEP_SPECS: Record<WorkflowKey, Record<string, StepSpec>> = {
  royc: Object.fromEntries(ROYC_STEPS.map((x) => [x.id, x])),
  "isquared-aut": Object.fromEntries(ISQ_STEPS.map((x) => [x.id, x])),
};

export function stepSpec(workflow: WorkflowKey, stepId: string): StepSpec | undefined {
  return STEP_SPECS[workflow]?.[stepId];
}

export const WORKFLOW_LABELS: Record<WorkflowKey, { name: string; gp: string; description: string }> = {
  royc: { name: "ROYC", gp: "ROYC Fund Operations", description: "Luxembourg feeder funds managed by ROYC (Helix, Northwind, Meridian, Fjordline, Boreal…)" },
  "isquared-aut": { name: "iSquared (AU unit trusts)", gp: "iSquared Capital", description: "Unit trusts for wholesale investors, administered by iSquared (Aurora, Copperline, Kestrel…)" },
};

export { COUNTRIES };
