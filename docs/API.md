# Saveful for Business — API Reference

464 endpoints across 65 areas. 446 require a bearer token; 18 are public.

All paths are prefixed `/api/v1`. Authenticate with `Authorization: Bearer <token>` from `POST /auth/login`.

> Generated from the running application. Regenerate with `npm run docs:openapi`.


## Contents

- [Admin · Sites](#admin-sites) — 1 endpoints
- [AdminAppUsers](#adminappusers) — 3 endpoints
- [AdminEnterpriseStructure](#adminenterprisestructure) — 15 endpoints
- [Auth](#auth) — 12 endpoints
- [Billing](#billing) — 10 endpoints
- [Charity](#charity) — 15 endpoints
- [CharityConnection](#charityconnection) — 8 endpoints
- [Claims](#claims) — 11 endpoints
- [Connection](#connection) — 13 endpoints
- [ConsolidatedAccess](#consolidatedaccess) — 4 endpoints
- [ConsolidatedCharity](#consolidatedcharity) — 11 endpoints
- [ConsolidatedCollections](#consolidatedcollections) — 17 endpoints
- [ConsolidatedContributions](#consolidatedcontributions) — 11 endpoints
- [ConsolidatedGroups](#consolidatedgroups) — 15 endpoints
- [ConsolidatedInvitations](#consolidatedinvitations) — 3 endpoints
- [ConsolidatedReports](#consolidatedreports) — 2 endpoints
- [ConsolidatedViews](#consolidatedviews) — 6 endpoints
- [Driver](#driver) — 13 endpoints
- [Enterprise · Activation (public)](#enterprise-activation-public) — 2 endpoints
- [Enterprise · Contracts & Invoices (admin)](#enterprise-contracts-invoices-admin) — 9 endpoints
- [Enterprise · Invitations](#enterprise-invitations) — 3 endpoints
- [Enterprise · Invoices (customer)](#enterprise-invoices-customer) — 1 endpoints
- [Enterprise · Organisation Profile](#enterprise-organisation-profile) — 2 endpoints
- [Enterprise · Provisioning (Saveful admin)](#enterprise-provisioning-saveful-admin) — 17 endpoints
- [Enterprise · Reporting](#enterprise-reporting) — 10 endpoints
- [Enterprise · Roles & Permissions](#enterprise-roles-permissions) — 1 endpoints
- [Enterprise · Sites (Saveful admin)](#enterprise-sites-saveful-admin) — 4 endpoints
- [Enterprise · Structure](#enterprise-structure) — 28 endpoints
- [Enterprise · Users](#enterprise-users) — 9 endpoints
- [Farmer & Consumer](#farmer-consumer) — 8 endpoints
- [Food Listings](#food-listings) — 11 endpoints
- [Geo Search](#geo-search) — 1 endpoints
- [Health](#health) — 1 endpoints
- [Health](#health) — 1 endpoints
- [Impact](#impact) — 8 endpoints
- [Make Food Count — Insights](#make-food-count-insights) — 4 endpoints
- [Make Food Count — Records](#make-food-count-records) — 9 endpoints
- [Make Food Count — Taxonomy](#make-food-count-taxonomy) — 1 endpoints
- [Module billing](#module-billing) — 1 endpoints
- [Module billing (admin)](#module-billing-admin) — 3 endpoints
- [Notification](#notification) — 12 endpoints
- [Organization](#organization) — 2 endpoints
- [Savers activation](#savers-activation) — 9 endpoints
- [Savers admin](#savers-admin) — 19 endpoints
- [Savers admin: modules & prices](#savers-admin-modules-prices) — 5 endpoints
- [Savers admin: outbox](#savers-admin-outbox) — 1 endpoints
- [Savers admin: recalls](#savers-admin-recalls) — 1 endpoints
- [Savers collections](#savers-collections) — 5 endpoints
- [Savers insights](#savers-insights) — 7 endpoints
- [Savers insights (portal)](#savers-insights-portal) — 5 endpoints
- [Savers internal (sv1)](#savers-internal-sv1) — 24 endpoints
- [Savers internal analytics (india-web)](#savers-internal-analytics-india-web) — 7 endpoints
- [Savers issues](#savers-issues) — 3 endpoints
- [Savers listings](#savers-listings) — 16 endpoints
- [Savers modules](#savers-modules) — 2 endpoints
- [Savers notification preferences](#savers-notification-preferences) — 2 endpoints
- [Savers products](#savers-products) — 9 endpoints
- [Savers recalls](#savers-recalls) — 1 endpoints
- [Savers recurring rules](#savers-recurring-rules) — 5 endpoints
- [Savers site settings](#savers-site-settings) — 2 endpoints
- [Savers statements](#savers-statements) — 2 endpoints
- [Savers store closure](#savers-store-closure) — 2 endpoints
- [Sites](#sites) — 10 endpoints
- [Stripe Webhook](#stripe-webhook) — 1 endpoints
- [Subscriptions](#subscriptions) — 8 endpoints


## Admin · Sites

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/admin/sites` | Bearer | List |


### `GET` /api/v1/admin/sites

List

**Auth:** Bearer token required


## AdminAppUsers

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/admin/app-users` | Bearer | List |
| `GET` | `/api/v1/admin/app-users/activity` | Bearer | List activity |
| `GET` | `/api/v1/admin/app-users/organisations/{organisationId}` | Bearer | Get organisation |


### `GET` /api/v1/admin/app-users

List

**Auth:** Bearer token required


### `GET` /api/v1/admin/app-users/activity

List activity

**Auth:** Bearer token required


### `GET` /api/v1/admin/app-users/organisations/{organisationId}

Get organisation

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |


## AdminEnterpriseStructure

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/admin/enterprise/{organisationId}/clusters` | Bearer | Create cluster |
| `PATCH` | `/api/v1/admin/enterprise/{organisationId}/clusters/{id}` | Bearer | Update cluster |
| `DELETE` | `/api/v1/admin/enterprise/{organisationId}/clusters/{id}` | Bearer | Delete cluster |
| `POST` | `/api/v1/admin/enterprise/{organisationId}/clusters/{id}/deactivate` | Bearer | Deactivate cluster |
| `POST` | `/api/v1/admin/enterprise/{organisationId}/clusters/{id}/reactivate` | Bearer | Reactivate cluster |
| `POST` | `/api/v1/admin/enterprise/{organisationId}/groups` | Bearer | Create group |
| `PATCH` | `/api/v1/admin/enterprise/{organisationId}/groups/{id}` | Bearer | Update group |
| `DELETE` | `/api/v1/admin/enterprise/{organisationId}/groups/{id}` | Bearer | Delete group |
| `POST` | `/api/v1/admin/enterprise/{organisationId}/groups/{id}/deactivate` | Bearer | Deactivate group |
| `POST` | `/api/v1/admin/enterprise/{organisationId}/groups/{id}/reactivate` | Bearer | Reactivate group |
| `POST` | `/api/v1/admin/enterprise/{organisationId}/territories` | Bearer | Create territory |
| `PATCH` | `/api/v1/admin/enterprise/{organisationId}/territories/{id}` | Bearer | Update territory |
| `DELETE` | `/api/v1/admin/enterprise/{organisationId}/territories/{id}` | Bearer | Delete territory |
| `POST` | `/api/v1/admin/enterprise/{organisationId}/territories/{id}/deactivate` | Bearer | Deactivate territory |
| `POST` | `/api/v1/admin/enterprise/{organisationId}/territories/{id}/reactivate` | Bearer | Reactivate territory |


### `POST` /api/v1/admin/enterprise/{organisationId}/clusters

Create cluster

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | yes | max length 120 |
| `code` | `string` | no | max length 40 |
| `description` | `string` | no | max length 500 |


### `PATCH` /api/v1/admin/enterprise/{organisationId}/clusters/{id}

Update cluster

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | no | max length 120 |
| `code` | `string` | no | max length 40 |
| `description` | `string` | no | max length 500 |


### `DELETE` /api/v1/admin/enterprise/{organisationId}/clusters/{id}

Delete cluster

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `id` | path | yes | number |


### `POST` /api/v1/admin/enterprise/{organisationId}/clusters/{id}/deactivate

Deactivate cluster

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `id` | path | yes | number |


### `POST` /api/v1/admin/enterprise/{organisationId}/clusters/{id}/reactivate

Reactivate cluster

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `id` | path | yes | number |


### `POST` /api/v1/admin/enterprise/{organisationId}/groups

Create group

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | yes | max length 120 |
| `code` | `string` | no | max length 40 |
| `description` | `string` | no | max length 500 |


### `PATCH` /api/v1/admin/enterprise/{organisationId}/groups/{id}

Update group

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | no | max length 120 |
| `code` | `string` | no | max length 40 |
| `description` | `string` | no | max length 500 |


### `DELETE` /api/v1/admin/enterprise/{organisationId}/groups/{id}

Delete group

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `id` | path | yes | number |


### `POST` /api/v1/admin/enterprise/{organisationId}/groups/{id}/deactivate

Deactivate group

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `id` | path | yes | number |


### `POST` /api/v1/admin/enterprise/{organisationId}/groups/{id}/reactivate

Reactivate group

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `id` | path | yes | number |


### `POST` /api/v1/admin/enterprise/{organisationId}/territories

Create territory

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | yes | max length 120 |
| `code` | `string` | no | max length 40 |
| `description` | `string` | no | max length 500 |


### `PATCH` /api/v1/admin/enterprise/{organisationId}/territories/{id}

Update territory

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | no | max length 120 |
| `code` | `string` | no | max length 40 |
| `description` | `string` | no | max length 500 |


### `DELETE` /api/v1/admin/enterprise/{organisationId}/territories/{id}

Delete territory

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `id` | path | yes | number |


### `POST` /api/v1/admin/enterprise/{organisationId}/territories/{id}/deactivate

Deactivate territory

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `id` | path | yes | number |


### `POST` /api/v1/admin/enterprise/{organisationId}/territories/{id}/reactivate

Reactivate territory

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `id` | path | yes | number |


## Auth

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/auth/forgot-password` | Public | Forgot password |
| `POST` | `/api/v1/auth/login` | Public | Login |
| `GET` | `/api/v1/auth/profile` | Bearer | Get profile |
| `PATCH` | `/api/v1/auth/profile` | Bearer | Update profile |
| `POST` | `/api/v1/auth/register/business` | Public | Register business |
| `POST` | `/api/v1/auth/register/charity` | Public | Register charity |
| `POST` | `/api/v1/auth/register/farmer-consumer` | Public | Register farmer consumer |
| `POST` | `/api/v1/auth/register/farmer-producer` | Public | Register farmer producer |
| `POST` | `/api/v1/auth/register/platform-admin` | Bearer | Platform admin JWT, or the one-time bootstrap header while PLATFORM_ADMIN_BOOTSTRAP_SECRET is set (R-SEC-05). |
| `POST` | `/api/v1/auth/resend-verification` | Public | Send verification otp |
| `POST` | `/api/v1/auth/reset-password` | Public | Reset password |
| `POST` | `/api/v1/auth/verify-email` | Public | Verify email |


### `POST` /api/v1/auth/forgot-password

Forgot password

**Auth:** Public — no token

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `email` | `string (email)` | yes | — |
| `targetApp` | `driver | business` | no | — |


### `POST` /api/v1/auth/login

Login

**Auth:** Public — no token

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `email` | `string (email)` | yes | — |
| `password` | `string` | yes | — |
| `targetApp` | `driver | business` | no | — |


### `GET` /api/v1/auth/profile

Get profile

**Auth:** Bearer token required


### `PATCH` /api/v1/auth/profile

Update profile

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `phoneNumber` | `string` | yes | — |


### `POST` /api/v1/auth/register/business

Register business

**Auth:** Public — no token

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `firstName` | `string` | yes | — |
| `lastName` | `string` | yes | — |
| `email` | `string (email)` | yes | — |
| `password` | `string` | yes | min length 8 |
| `mobile` | `string` | yes | — |
| `businessName` | `string` | yes | — |
| `businessAddress` | `string` | yes | — |
| `registrationNumber` | `string` | no | — |
| `brandName` | `string` | no | — |
| `venueType` | `CAFE_RESTAURANT | BAKERY | CATERER | GROCERY_STORE | FOOD_TRUCK | CATERING_SERVICE | HOTEL | WEDDING_VENUE | CLOUD_KITCHEN | FARM | PRODUCE_MARKET_GARDEN | LIVESTOCK_FARM | MIXED_FARM | ORCHARD | PROCESSING_FACILITY | OTHER` | no | — |
| `orgType` | `BUSINESS_SINGLE | BUSINESS_MULTI | CHARITY | CHARITY_SINGLE | CHARITY_MULTI | FARMER_PRODUCER | FARMER_CONSUMER` | yes | — |
| `region` | `IN | US | AU` | yes | — |
| `latitude` | `number` | yes | — |
| `longitude` | `number` | yes | — |


### `POST` /api/v1/auth/register/charity

Register charity

**Auth:** Public — no token

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `firstName` | `string` | yes | — |
| `lastName` | `string` | yes | — |
| `email` | `string (email)` | yes | — |
| `password` | `string` | yes | min length 8 |
| `mobile` | `string` | no | — |
| `charityName` | `string` | yes | — |
| `charityAddress` | `string` | yes | — |
| `registrationNumber` | `string` | no | — |
| `brandName` | `string` | no | — |
| `region` | `IN | US | AU` | yes | — |
| `latitude` | `number` | no | — |
| `longitude` | `number` | no | — |
| `charityType` | `BUSINESS_SINGLE | BUSINESS_MULTI | CHARITY | CHARITY_SINGLE | CHARITY_MULTI | FARMER_PRODUCER | FARMER_CONSUMER` | yes | — |
| `pickupPostCode` | `string` | no | — |
| `pickupRadiusKm` | `number` | no | — |


### `POST` /api/v1/auth/register/farmer-consumer

Register farmer consumer

**Auth:** Public — no token

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `firstName` | `string` | yes | — |
| `lastName` | `string` | yes | — |
| `email` | `string (email)` | yes | — |
| `password` | `string` | yes | min length 8 |
| `mobile` | `string` | no | — |
| `farmName` | `string` | yes | — |
| `businessName` | `string` | yes | — |
| `address` | `string` | yes | — |
| `brandName` | `string` | no | — |
| `venueType` | `CAFE_RESTAURANT | BAKERY | CATERER | GROCERY_STORE | FOOD_TRUCK | CATERING_SERVICE | HOTEL | WEDDING_VENUE | CLOUD_KITCHEN | FARM | PRODUCE_MARKET_GARDEN | LIVESTOCK_FARM | MIXED_FARM | ORCHARD | PROCESSING_FACILITY | OTHER` | no | — |
| `region` | `IN | US | AU` | yes | — |
| `latitude` | `number` | yes | — |
| `longitude` | `number` | yes | — |


### `POST` /api/v1/auth/register/farmer-producer

Register farmer producer

**Auth:** Public — no token

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `firstName` | `string` | yes | — |
| `lastName` | `string` | yes | — |
| `email` | `string (email)` | yes | — |
| `password` | `string` | yes | min length 8 |
| `mobileNumber` | `string` | no | — |
| `businessName` | `string` | yes | — |
| `businessAddress` | `string` | yes | — |
| `brandName` | `string` | no | — |
| `venueType` | `CAFE_RESTAURANT | BAKERY | CATERER | GROCERY_STORE | FOOD_TRUCK | CATERING_SERVICE | HOTEL | WEDDING_VENUE | CLOUD_KITCHEN | FARM | PRODUCE_MARKET_GARDEN | LIVESTOCK_FARM | MIXED_FARM | ORCHARD | PROCESSING_FACILITY | OTHER` | no | — |
| `orgType` | `BUSINESS_SINGLE | BUSINESS_MULTI | CHARITY | CHARITY_SINGLE | CHARITY_MULTI | FARMER_PRODUCER | FARMER_CONSUMER` | yes | — |
| `region` | `IN | US | AU` | yes | — |
| `latitude` | `number` | yes | — |
| `longitude` | `number` | yes | — |


### `POST` /api/v1/auth/register/platform-admin

Platform admin JWT, or the one-time bootstrap header while PLATFORM_ADMIN_BOOTSTRAP_SECRET is set (R-SEC-05).

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `x-platform-admin-bootstrap` | header | no | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `firstName` | `string` | yes | — |
| `lastName` | `string` | yes | — |
| `email` | `string (email)` | yes | — |
| `password` | `string` | yes | min length 8 |


### `POST` /api/v1/auth/resend-verification

Send verification otp

**Auth:** Public — no token

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `email` | `string` | yes | — |


### `POST` /api/v1/auth/reset-password

Reset password

**Auth:** Public — no token

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `email` | `string (email)` | yes | — |
| `otp` | `string` | yes | — |
| `newPassword` | `string` | yes | min length 8 |


### `POST` /api/v1/auth/verify-email

Verify email

**Auth:** Public — no token

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `email` | `string (email)` | yes | — |
| `otp` | `string` | yes | — |


## Billing

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/billing/cancel` | Bearer | Ends the plan at the close of the paid period — access continues until then. |
| `POST` | `/api/v1/billing/change-plan` | Bearer | Switches plans: gaining a module bills now, losing or switching one waits. |
| `DELETE` | `/api/v1/billing/change-plan/pending` | Bearer | Cancel pending change |
| `POST` | `/api/v1/billing/change-plan/preview` | Bearer | Dry run of `change-plan` — backs the confirmation dialog. |
| `POST` | `/api/v1/billing/checkout` | Bearer | Returns a Stripe-hosted Checkout URL for the client to redirect to. |
| `POST` | `/api/v1/billing/enterprise-enquiry` | Bearer | Enterprise enquiry |
| `GET` | `/api/v1/billing/payments` | Bearer | List payments |
| `POST` | `/api/v1/billing/portal` | Bearer | Stripe billing portal — card updates, invoices, self-serve cancellation. |
| `POST` | `/api/v1/billing/resume` | Bearer | Undoes a scheduled cancellation before the period closes. |
| `POST` | `/api/v1/billing/trial` | Bearer | Starts the plan's free trial (400 TRIAL_NOT_OFFERED for Make Food Count). |


### `POST` /api/v1/billing/cancel

Ends the plan at the close of the paid period — access continues until then.

**Auth:** Bearer token required


### `POST` /api/v1/billing/change-plan

Switches plans: gaining a module bills now, losing or switching one waits.

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `planId` | `number` | yes | — |
| `billingCycle` | `MONTHLY | ANNUAL` | no | — |


### `DELETE` /api/v1/billing/change-plan/pending

Cancel pending change

**Auth:** Bearer token required


### `POST` /api/v1/billing/change-plan/preview

Dry run of `change-plan` — backs the confirmation dialog.

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `planId` | `number` | yes | — |
| `billingCycle` | `MONTHLY | ANNUAL` | no | — |


### `POST` /api/v1/billing/checkout

Returns a Stripe-hosted Checkout URL for the client to redirect to.

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `planId` | `number` | yes | — |
| `billingCycle` | `MONTHLY | ANNUAL` | yes | — |


### `POST` /api/v1/billing/enterprise-enquiry

Enterprise enquiry

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `firstName` | `string` | yes | — |
| `lastName` | `string` | yes | — |
| `businessName` | `string` | yes | — |
| `businessType` | `string` | yes | — |
| `mobile` | `string` | yes | — |
| `locationBand` | `BAND_10_25 | BAND_26_50 | BAND_51_100 | BAND_100_PLUS` | yes | — |
| `contactWindow` | `ASAP | MORNING | AFTERNOON | ANY_TIME` | yes | — |
| `message` | `string` | no | max length 2000 |


### `GET` /api/v1/billing/payments

List payments

**Auth:** Bearer token required


### `POST` /api/v1/billing/portal

Stripe billing portal — card updates, invoices, self-serve cancellation.

**Auth:** Bearer token required


### `POST` /api/v1/billing/resume

Undoes a scheduled cancellation before the period closes.

**Auth:** Bearer token required


### `POST` /api/v1/billing/trial

Starts the plan's free trial (400 TRIAL_NOT_OFFERED for Make Food Count).

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `planId` | `number` | yes | — |
| `billingCycle` | `MONTHLY | ANNUAL` | no | — |


## Charity

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/charity/locations` | Bearer | List locations |
| `POST` | `/api/v1/charity/locations` | Bearer | Add location |
| `GET` | `/api/v1/charity/locations/{id}` | Bearer | Get location |
| `PATCH` | `/api/v1/charity/locations/{id}` | Bearer | Update location |
| `DELETE` | `/api/v1/charity/locations/{id}` | Bearer | Deactivate location |
| `POST` | `/api/v1/charity/locations/{id}/activate` | Bearer | Reactivate location |
| `GET` | `/api/v1/charity/users` | Bearer | List users |
| `POST` | `/api/v1/charity/users` | Bearer | Add member |
| `GET` | `/api/v1/charity/users/{userId}` | Bearer | Get user |
| `PATCH` | `/api/v1/charity/users/{userId}` | Bearer | Update user |
| `DELETE` | `/api/v1/charity/users/{userId}` | Bearer | Delete user |
| `POST` | `/api/v1/charity/users/{userId}/activate` | Bearer | Activate user |
| `POST` | `/api/v1/charity/users/{userId}/deactivate` | Bearer | Deactivate user |
| `DELETE` | `/api/v1/charity/users/{userId}/locations/{locationId}` | Bearer | Remove user from location |
| `POST` | `/api/v1/charity/users/{userId}/resend-invite` | Bearer | Resend invite |


### `GET` /api/v1/charity/locations

List locations

**Auth:** Bearer token required


### `POST` /api/v1/charity/locations

Add location

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `locationName` | `string` | yes | — |
| `address` | `string` | yes | — |
| `postcode` | `string` | yes | — |
| `adminContactName` | `string` | yes | — |
| `adminEmail` | `string (email)` | yes | — |
| `adminMobile` | `string` | yes | — |
| `adminPassword` | `string` | yes | min length 8 |
| `radiusKm` | `number` | no | — |
| `latitude` | `number` | no | — |
| `longitude` | `number` | no | — |


### `GET` /api/v1/charity/locations/{id}

Get location

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `PATCH` /api/v1/charity/locations/{id}

Update location

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `locationName` | `string` | no | — |
| `address` | `string` | no | — |
| `postcode` | `string` | no | — |
| `contactName` | `string` | no | — |
| `contactEmail` | `string (email)` | no | — |
| `contactMobile` | `string` | no | — |
| `radiusKm` | `number` | no | — |
| `pickupRadiusKm` | `number` | no | — |
| `acceptsChilledFood` | `boolean` | no | — |
| `latitude` | `number` | no | — |
| `longitude` | `number` | no | — |


### `DELETE` /api/v1/charity/locations/{id}

Deactivate location

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/charity/locations/{id}/activate

Reactivate location

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `GET` /api/v1/charity/users

List users

**Auth:** Bearer token required


### `POST` /api/v1/charity/users

Add member

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `firstName` | `string` | yes | — |
| `lastName` | `string` | yes | — |
| `email` | `string (email)` | yes | — |
| `mobile` | `string` | no | — |
| `role` | `HEAD_OFFICE_ADMIN | HEAD_OFFICE | LOCATION_ADMIN | TEAM_MEMBER | DRIVER` | yes | — |
| `password` | `string` | yes | min length 8 |
| `locationId` | `number` | no | — |
| `canClaimPickupsDirectly` | `boolean` | no | — |


### `GET` /api/v1/charity/users/{userId}

Get user

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |


### `PATCH` /api/v1/charity/users/{userId}

Update user

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `firstName` | `string` | no | — |
| `lastName` | `string` | no | — |
| `mobile` | `string` | no | — |
| `canClaimPickupsDirectly` | `boolean` | no | — |


### `DELETE` /api/v1/charity/users/{userId}

Delete user

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |


### `POST` /api/v1/charity/users/{userId}/activate

Activate user

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |


### `POST` /api/v1/charity/users/{userId}/deactivate

Deactivate user

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |


### `DELETE` /api/v1/charity/users/{userId}/locations/{locationId}

Remove user from location

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |
| `locationId` | path | yes | number |


### `POST` /api/v1/charity/users/{userId}/resend-invite

Resend invite

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `newPassword` | `string` | yes | min length 8 |


## CharityConnection

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/charity/connections` | Bearer | Invitations and active relationships for this charity. |
| `POST` | `/api/v1/charity/connections/days/{dayId}/cannot-collect` | Bearer | "Can't collect today" — releases that day's surplus to the network. |
| `GET` | `/api/v1/charity/connections/today` | Bearer | Today's reserved collections — Confirm or Can't collect. |
| `DELETE` | `/api/v1/charity/connections/{id}` | Bearer | End |
| `POST` | `/api/v1/charity/connections/{id}/accept` | Bearer | Accept |
| `POST` | `/api/v1/charity/connections/{id}/decline` | Bearer | Decline |
| `POST` | `/api/v1/charity/connections/{id}/pause` | Bearer | Pause |
| `POST` | `/api/v1/charity/connections/{id}/resume` | Bearer | Resume |


### `GET` /api/v1/charity/connections

Invitations and active relationships for this charity.

**Auth:** Bearer token required


### `POST` /api/v1/charity/connections/days/{dayId}/cannot-collect

"Can't collect today" — releases that day's surplus to the network.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `dayId` | path | yes | number |


### `GET` /api/v1/charity/connections/today

Today's reserved collections — Confirm or Can't collect.

**Auth:** Bearer token required


### `DELETE` /api/v1/charity/connections/{id}

End

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/charity/connections/{id}/accept

Accept

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/charity/connections/{id}/decline

Decline

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/charity/connections/{id}/pause

Pause

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/charity/connections/{id}/resume

Resume

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


## Claims

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/claims` | Bearer | Claim |
| `GET` | `/api/v1/claims/listing/{listingId}` | Bearer | Get listing claims |
| `GET` | `/api/v1/claims/listing/{listingId}/activity` | Bearer | Get claim activity |
| `GET` | `/api/v1/claims/my` | Bearer | Get my claims |
| `DELETE` | `/api/v1/claims/{id}` | Bearer | Cancel |
| `PATCH` | `/api/v1/claims/{id}/collected` | Bearer | Mark collected |
| `PATCH` | `/api/v1/claims/{id}/confirm` | Bearer | Confirm |
| `PATCH` | `/api/v1/claims/{id}/driver-rating` | Bearer | Charity/farmer or food business rates the driver after delivery. |
| `PATCH` | `/api/v1/claims/{id}/provider-feedback` | Bearer | Restaurant confirms collection and rates the charity/farmer. |
| `PATCH` | `/api/v1/claims/{id}/rating` | Bearer | Submit / update feedback for a collected claim. |
| `POST` | `/api/v1/claims/{id}/request-driver` | Bearer | Request driver |


### `POST` /api/v1/claims

Claim

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `listingId` | `number` | yes | — |
| `claimMode` | `PARTIAL | FULL` | yes | — |
| `claimItems` | `ClaimItemDto[]` | no | — |
| `claimItems[].foodItemId` | `number` | yes | — |
| `claimItems[].qtyKg` | `number` | yes | min 1 |


### `GET` /api/v1/claims/listing/{listingId}

Get listing claims

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `listingId` | path | yes | number |


### `GET` /api/v1/claims/listing/{listingId}/activity

Get claim activity

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `listingId` | path | yes | number |


### `GET` /api/v1/claims/my

Get my claims

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `status` | query | no | string |
| `limit` | query | no | any |
| `page` | query | no | any |


### `DELETE` /api/v1/claims/{id}

Cancel

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `PATCH` /api/v1/claims/{id}/collected

Mark collected

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `rating` | `number` | no | min 1, max 5 |
| `ratingNote` | `string` | no | — |


### `PATCH` /api/v1/claims/{id}/confirm

Confirm

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `PATCH` /api/v1/claims/{id}/driver-rating

Charity/farmer or food business rates the driver after delivery.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `rating` | `number` | yes | min 1, max 5 |
| `ratingNote` | `string` | no | — |


### `PATCH` /api/v1/claims/{id}/provider-feedback

Restaurant confirms collection and rates the charity/farmer.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `didCollect` | `boolean` | yes | — |
| `rating` | `number` | no | min 1, max 5 |
| `ratingNote` | `string` | no | — |


### `PATCH` /api/v1/claims/{id}/rating

Submit / update feedback for a collected claim.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `rating` | `number` | yes | min 1, max 5 |
| `ratingNote` | `string` | no | — |


### `POST` /api/v1/claims/{id}/request-driver

Request driver

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


## Connection

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/connections` | Bearer | Invite a charity to collect regularly from one site. |
| `POST` | `/api/v1/connections/days/{dayId}/no-surplus` | Bearer | Nothing today — the charity is told rather than left waiting. |
| `POST` | `/api/v1/connections/days/{dayId}/reassign` | Bearer | Move a reserved listing to another connection whose window is still open. |
| `POST` | `/api/v1/connections/days/{dayId}/release` | Bearer | The business answering the cut-off prompt. |
| `POST` | `/api/v1/connections/days/{dayId}/surplus` | Bearer | Add surplus |
| `GET` | `/api/v1/connections/site/{siteId}` | Bearer | Every Connection on a site, with its running totals. |
| `PATCH` | `/api/v1/connections/site/{siteId}/timezone` | Bearer | IANA zone the site's wall-clock windows resolve against. |
| `GET` | `/api/v1/connections/site/{siteId}/today` | Bearer | Due collections for Surplus — who is expected and the pickup window. |
| `GET` | `/api/v1/connections/{id}` | Bearer | Get one |
| `PATCH` | `/api/v1/connections/{id}` | Bearer | Edit days, window, typical surplus or notes. Status stays as it is. |
| `DELETE` | `/api/v1/connections/{id}` | Bearer | End |
| `POST` | `/api/v1/connections/{id}/pause` | Bearer | Pause |
| `POST` | `/api/v1/connections/{id}/resume` | Bearer | Resume |


### `POST` /api/v1/connections

Invite a charity to collect regularly from one site.

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `donorSiteId` | `number` | yes | — |
| `receiverSiteId` | `number` | yes | — |
| `daysOfWeek` | `number[]` | yes | min 1 item(s) |
| `windowStart` | `string` | yes | — |
| `windowEnd` | `string` | yes | — |
| `leadTimeMinutes` | `number` | no | min 0 |
| `cutoffMinutes` | `number` | no | min 0 |
| `typicalSurplus` | `string` | no | max length 200 |
| `typicalQuantity` | `string` | no | max length 200 |
| `notes` | `string` | no | max length 500 |


### `POST` /api/v1/connections/days/{dayId}/no-surplus

Nothing today — the charity is told rather than left waiting.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `dayId` | path | yes | number |


### `POST` /api/v1/connections/days/{dayId}/reassign

Move a reserved listing to another connection whose window is still open.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `dayId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `toConnectionId` | `number` | yes | — |


### `POST` /api/v1/connections/days/{dayId}/release

The business answering the cut-off prompt.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `dayId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `pickupFromTime` | `string` | no | — |
| `pickupByTime` | `string` | no | — |
| `bestBefore` | `string` | no | — |


### `POST` /api/v1/connections/days/{dayId}/surplus

Add surplus

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `dayId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `items` | `SurplusItemDto[]` | yes | min 1 item(s) |
| `items[].name` | `string` | yes | max length 120 |
| `items[].quantityKg` | `number` | yes | min 0 |
| `items[].category` | `string` | no | max length 120 |
| `collectionNotes` | `string` | no | max length 500 |
| `needsRefrigeration` | `boolean` | no | — |
| `needsFreezer` | `boolean` | no | — |
| `needsAmbient` | `boolean` | no | — |
| `needsHot` | `boolean` | no | — |
| `needsReheating` | `boolean` | no | — |
| `isSafeForDonation` | `boolean` | no | — |
| `allergens` | `string[]` | no | max 20 items |
| `photoUrls` | `string[]` | no | max 5 items |


### `GET` /api/v1/connections/site/{siteId}

Every Connection on a site, with its running totals.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |


### `PATCH` /api/v1/connections/site/{siteId}/timezone

IANA zone the site's wall-clock windows resolve against.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `timezone` | `string` | yes | max length 64 |


### `GET` /api/v1/connections/site/{siteId}/today

Due collections for Surplus — who is expected and the pickup window.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |


### `GET` /api/v1/connections/{id}

Get one

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `PATCH` /api/v1/connections/{id}

Edit days, window, typical surplus or notes. Status stays as it is.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `daysOfWeek` | `number[]` | no | — |
| `windowStart` | `string` | no | — |
| `windowEnd` | `string` | no | — |
| `leadTimeMinutes` | `number` | no | min 0 |
| `cutoffMinutes` | `number` | no | min 0 |
| `typicalSurplus` | `string` | no | max length 200 |
| `typicalQuantity` | `string` | no | max length 200 |
| `notes` | `string` | no | max length 500 |


### `DELETE` /api/v1/connections/{id}

End

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/connections/{id}/pause

Pause

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/connections/{id}/resume

Resume

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


## ConsolidatedAccess

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/consolidated/declarations` | Bearer | The exact declaration wording. Served rather than hard-coded in the client |
| `GET` | `/api/v1/consolidated/me` | Bearer | What this user can do, so the client need not infer it from roles. |
| `GET` | `/api/v1/consolidated/permissions` | Bearer | Org owner only. |
| `PATCH` | `/api/v1/consolidated/permissions/{userId}` | Bearer | Org owner only. Withdrawing also removes their manager memberships. |


### `GET` /api/v1/consolidated/declarations

The exact declaration wording. Served rather than hard-coded in the client

**Auth:** Bearer token required


### `GET` /api/v1/consolidated/me

What this user can do, so the client need not infer it from roles.

**Auth:** Bearer token required


### `GET` /api/v1/consolidated/permissions

Org owner only.

**Auth:** Bearer token required


### `PATCH` /api/v1/consolidated/permissions/{userId}

Org owner only. Withdrawing also removes their manager memberships.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `canManageConsolidated` | `boolean` | yes | — |


## ConsolidatedCharity

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/consolidated/charity/changes/{changeId}/acknowledge` | Bearer | Confirms the charity has seen a change made after they claimed. |
| `GET` | `/api/v1/consolidated/charity/chilled-food` | Bearer | Chilled food pending |
| `PUT` | `/api/v1/consolidated/charity/chilled-food` | Bearer | First answer wins; 403 PC_NOT_YOUR_SITE (nothing saved) for a site the caller can't answer. |
| `GET` | `/api/v1/consolidated/charity/claims/{claimId}/item-check` | Bearer | The items to confirm, the declaration, and any change awaiting review. |
| `POST` | `/api/v1/consolidated/charity/claims/{claimId}/item-check` | Bearer | Records what was accepted, rejected and unavailable, item by item. |
| `POST` | `/api/v1/consolidated/charity/claims/{claimId}/problem` | Bearer | Something was wrong with the pickup: saved and emailed to Saveful support. Photos as `photos`. |
| `GET` | `/api/v1/consolidated/charity/invitations` | Bearer | List invitations |
| `GET` | `/api/v1/consolidated/charity/invitations/{id}` | Bearer | Invitation |
| `POST` | `/api/v1/consolidated/charity/invitations/{id}/accept` | Bearer | BR5: first to accept wins. 409 PC_INVITATION_CLOSED with `reason` otherwise. |
| `POST` | `/api/v1/consolidated/charity/invitations/{id}/decline` | Bearer | Decline |
| `POST` | `/api/v1/consolidated/charity/invitations/{id}/withdraw` | Bearer | BR9: the accepted charity can no longer collect. |


### `POST` /api/v1/consolidated/charity/changes/{changeId}/acknowledge

Confirms the charity has seen a change made after they claimed.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `changeId` | path | yes | number |


### `GET` /api/v1/consolidated/charity/chilled-food

Chilled food pending

**Auth:** Bearer token required


### `PUT` /api/v1/consolidated/charity/chilled-food

First answer wins; 403 PC_NOT_YOUR_SITE (nothing saved) for a site the caller can't answer.

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `sites` | `ChilledFoodAnswerDto[]` | yes | max 500 items |
| `sites[].siteId` | `number` | yes | — |
| `sites[].acceptsChilledFood` | `boolean` | yes | — |


### `GET` /api/v1/consolidated/charity/claims/{claimId}/item-check

The items to confirm, the declaration, and any change awaiting review.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `claimId` | path | yes | number |


### `POST` /api/v1/consolidated/charity/claims/{claimId}/item-check

Records what was accepted, rejected and unavailable, item by item.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `claimId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `items` | `ItemCheckLineDto[]` | yes | min 1 item(s) |
| `items[].masterFoodItemId` | `number` | yes | — |
| `items[].acceptedQtyKg` | `number` | yes | min 0 |
| `items[].rejectedQtyKg` | `number` | yes | min 0 |
| `items[].unavailableQtyKg` | `number` | yes | min 0 |
| `items[].rejectionReason` | `OTHER | QUALITY | TEMPERATURE | PACKAGING_DAMAGED | PAST_DATE | NOT_AS_DESCRIBED | CANNOT_TRANSPORT | CANNOT_STORE` | no | — |
| `items[].rejectionNote` | `string` | no | max length 500 |
| `declaration` | `DeclarationAcceptanceDto` | yes | — |
| `declaration.version` | `string` | yes | — |
| `declaration.accepted` | `boolean` | yes | — |
| `rating` | `number` | no | min 1, max 5 |
| `ratingNote` | `string` | no | max length 500 |


### `POST` /api/v1/consolidated/charity/claims/{claimId}/problem

Something was wrong with the pickup: saved and emailed to Saveful support. Photos as `photos`.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `claimId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `OTHER | FOOD_NOT_SUITABLE | FOOD_NOT_THERE | NO_ACCESS` | yes | — |
| `details` | `string` | no | max length 1000 |
| `supportHandles` | `boolean` | yes | — |


### `GET` /api/v1/consolidated/charity/invitations

List invitations

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `status` | query | no | open | all |


### `GET` /api/v1/consolidated/charity/invitations/{id}

Invitation

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/consolidated/charity/invitations/{id}/accept

BR5: first to accept wins. 409 PC_INVITATION_CLOSED with `reason` otherwise.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/consolidated/charity/invitations/{id}/decline

Decline

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/consolidated/charity/invitations/{id}/withdraw

BR9: the accepted charity can no longer collect.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


## ConsolidatedCollections

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/consolidated/collections/{id}` | Bearer | The event dashboard (SPEC §7.6). A site user sees only their own sites. |
| `PATCH` | `/api/v1/consolidated/collections/{id}` | Bearer | Edits this occurrence only, detaching it from its series. |
| `POST` | `/api/v1/consolidated/collections/{id}/cancel` | Bearer | Cancel |
| `POST` | `/api/v1/consolidated/collections/{id}/charity-heads-up` | Bearer | Heads-up to nearby charities that the collection is coming, before it is published. |
| `POST` | `/api/v1/consolidated/collections/{id}/close` | Bearer | Close |
| `POST` | `/api/v1/consolidated/collections/{id}/offer-to-everyone` | Bearer | BR8 / AC8: stop waiting for preferred charities. Returns the dashboard. |
| `POST` | `/api/v1/consolidated/collections/{id}/publish` | Bearer | Builds the one listing a charity sees and makes it discoverable. |
| `GET` | `/api/v1/consolidated/collections/{id}/publish-preview` | Bearer | Publish preview |
| `POST` | `/api/v1/consolidated/collections/{id}/release` | Bearer | X2: host-only Release to everyone of an exclusive listing. Returns the dashboard. |
| `POST` | `/api/v1/consolidated/collections/{id}/remind` | Bearer | Remind |
| `POST` | `/api/v1/consolidated/collections/{id}/reopen` | Bearer | Reopens for a while longer. Never past the end of handover. |
| `POST` | `/api/v1/consolidated/collections/{id}/sync` | Bearer | Rebuilds the published listing after a change to what is included. |
| `POST` | `/api/v1/consolidated/contributions/{id}/exclude` | Bearer | Drops a contribution from the collection. The record stays for the site. |
| `POST` | `/api/v1/consolidated/contributions/{id}/receipt` | Bearer | Receipt |
| `GET` | `/api/v1/consolidated/groups/{groupId}/collections` | Bearer | List for group |
| `PATCH` | `/api/v1/consolidated/schedules/{id}` | Bearer | Update schedule |
| `POST` | `/api/v1/consolidated/schedules/{id}/end` | Bearer | Stops the series from a date, cancelling anything upcoming. |


### `GET` /api/v1/consolidated/collections/{id}

The event dashboard (SPEC §7.6). A site user sees only their own sites.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `PATCH` /api/v1/consolidated/collections/{id}

Edits this occurrence only, detaching it from its series.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `collectionPointId` | `number` | no | — |
| `submissionsCloseTime` | `string` | no | — |
| `handoverStartTime` | `string` | no | — |
| `handoverEndTime` | `string` | no | — |
| `pickupStartTime` | `string` | no | — |
| `pickupEndTime` | `string` | no | — |
| `contactName` | `string` | no | max length 120 |
| `contactPhone` | `string` | no | max length 30 |
| `instructions` | `string` | no | max length 1000 |
| `suitabilityNotes` | `string` | no | max length 1000 |
| `participatingSiteIds` | `number[]` | no | — |
| `collectorMode` | `ANY_NEARBY | PREFERRED_FIRST` | no | — |
| `preferredCharitySiteIds` | `number[]` | no | max 20 items |


### `POST` /api/v1/consolidated/collections/{id}/cancel

Cancel

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | yes | max length 500 |


### `POST` /api/v1/consolidated/collections/{id}/charity-heads-up

Heads-up to nearby charities that the collection is coming, before it is published.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/consolidated/collections/{id}/close

Close

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/consolidated/collections/{id}/offer-to-everyone

BR8 / AC8: stop waiting for preferred charities. Returns the dashboard.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/consolidated/collections/{id}/publish

Builds the one listing a charity sees and makes it discoverable.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `declaration` | `DeclarationAcceptanceDto` | yes | — |
| `declaration.version` | `string` | yes | — |
| `declaration.accepted` | `boolean` | yes | — |


### `GET` /api/v1/consolidated/collections/{id}/publish-preview

Publish preview

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/consolidated/collections/{id}/release

X2: host-only Release to everyone of an exclusive listing. Returns the dashboard.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/consolidated/collections/{id}/remind

Remind

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteIds` | `number[]` | no | — |


### `POST` /api/v1/consolidated/collections/{id}/reopen

Reopens for a while longer. Never past the end of handover.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `until` | `string` | yes | — |


### `POST` /api/v1/consolidated/collections/{id}/sync

Rebuilds the published listing after a change to what is included.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/consolidated/contributions/{id}/exclude

Drops a contribution from the collection. The record stays for the site.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | yes | max length 500 |


### `POST` /api/v1/consolidated/contributions/{id}/receipt

Receipt

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `received` | `boolean` | yes | — |
| `items` | `VerifiedItemDto[]` | no | — |
| `items[].itemId` | `number` | yes | — |
| `items[].verifiedQtyKg` | `number` | yes | min 0 |
| `note` | `string` | no | max length 500 |


### `GET` /api/v1/consolidated/groups/{groupId}/collections

List for group

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `groupId` | path | yes | number |
| `from` | query | no | string |
| `to` | query | no | string |


### `PATCH` /api/v1/consolidated/schedules/{id}

Update schedule

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `collectionPointId` | `number` | no | — |
| `method` | `SITE_DROP_OFF | INTERNAL_COLLECTION` | no | — |
| `recurrence` | `ONE_OFF | DAILY | WEEKLY | SELECTED_WEEKDAYS | CUSTOM_DATES` | no | — |
| `startDate` | `string` | no | — |
| `endDate` | `string` | no | — |
| `daysOfWeek` | `number[]` | no | — |
| `customDates` | `string[]` | no | — |
| `opensDaysBefore` | `number` | no | min 0, max 30 |
| `submissionsCloseTime` | `string` | no | — |
| `handoverStartTime` | `string` | no | — |
| `handoverEndTime` | `string` | no | — |
| `pickupStartTime` | `string` | no | — |
| `pickupEndTime` | `string` | no | — |
| `contactName` | `string` | no | max length 120 |
| `contactPhone` | `string` | no | max length 30 |
| `instructions` | `string` | no | max length 1000 |
| `suitabilityNotes` | `string` | no | max length 1000 |
| `participatingSiteIds` | `number[]` | no | — |
| `collectorMode` | `ANY_NEARBY | PREFERRED_FIRST` | no | — |
| `preferredCharitySiteIds` | `number[]` | no | max 20 items |
| `rememberForGroup` | `boolean` | no | — |


### `POST` /api/v1/consolidated/schedules/{id}/end

Stops the series from a date, cancelling anything upcoming.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `fromDate` | `string` | yes | — |


## ConsolidatedContributions

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/consolidated/change-requests/{id}/approve` | Bearer | Approve change |
| `POST` | `/api/v1/consolidated/change-requests/{id}/reject` | Bearer | Reject change |
| `GET` | `/api/v1/consolidated/collections/{id}/change-requests` | Bearer | List change requests |
| `POST` | `/api/v1/consolidated/collections/{id}/contributions` | Bearer | Submit this site's food. After the deadline it becomes a late request. |
| `POST` | `/api/v1/consolidated/collections/{id}/no-contribution` | Bearer | The site has no food for this collection: it has responded, and reminders stop. |
| `PATCH` | `/api/v1/consolidated/contributions/{id}` | Bearer | Before publish this applies directly; after, it becomes a change request. |
| `POST` | `/api/v1/consolidated/contributions/{id}/approve-late` | Bearer | Approve late |
| `POST` | `/api/v1/consolidated/contributions/{id}/handover` | Bearer | Confirms the food physically moved. Calling it twice is a no-op. |
| `POST` | `/api/v1/consolidated/contributions/{id}/reject-late` | Bearer | Reject late |
| `POST` | `/api/v1/consolidated/contributions/{id}/withdraw` | Bearer | Withdraw |
| `GET` | `/api/v1/consolidated/sites/{siteId}/open-collections` | Bearer | Collections this site can still list food into. |


### `POST` /api/v1/consolidated/change-requests/{id}/approve

Approve change

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | no | max length 500 |


### `POST` /api/v1/consolidated/change-requests/{id}/reject

Reject change

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | no | max length 500 |


### `GET` /api/v1/consolidated/collections/{id}/change-requests

List change requests

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/consolidated/collections/{id}/contributions

Submit this site's food. After the deadline it becomes a late request.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteId` | `number` | yes | — |
| `foodItems` | `ContributionItemDto[]` | yes | min 1 item(s) |
| `foodItems[].name` | `string` | yes | max length 160 |
| `foodItems[].totalQtyKg` | `number` | yes | min 1 |
| `foodItems[].unit` | `string` | no | max length 40 |
| `foodItems[].category` | `string` | no | max length 80 |
| `foodItems[].quantityDescription` | `string` | no | max length 80 |
| `bestBefore` | `string` | yes | — |
| `needsRefrigeration` | `boolean` | no | — |
| `needsAmbient` | `boolean` | no | — |
| `needsFreezer` | `boolean` | no | — |
| `needsHot` | `boolean` | no | — |
| `needsReheating` | `boolean` | no | — |
| `allergens` | `string[]` | no | — |
| `photoUrls` | `string[]` | no | — |
| `collectionNotes` | `string` | no | max length 1000 |
| `declaration` | `DeclarationAcceptanceDto` | yes | — |
| `declaration.version` | `string` | yes | — |
| `declaration.accepted` | `boolean` | yes | — |


### `POST` /api/v1/consolidated/collections/{id}/no-contribution

The site has no food for this collection: it has responded, and reminders stop.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `PATCH` /api/v1/consolidated/contributions/{id}

Before publish this applies directly; after, it becomes a change request.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `foodItems` | `ContributionItemDto[]` | no | min 1 item(s) |
| `foodItems[].name` | `string` | yes | max length 160 |
| `foodItems[].totalQtyKg` | `number` | yes | min 1 |
| `foodItems[].unit` | `string` | no | max length 40 |
| `foodItems[].category` | `string` | no | max length 80 |
| `foodItems[].quantityDescription` | `string` | no | max length 80 |
| `bestBefore` | `string` | no | — |
| `needsRefrigeration` | `boolean` | no | — |
| `needsAmbient` | `boolean` | no | — |
| `needsFreezer` | `boolean` | no | — |
| `needsHot` | `boolean` | no | — |
| `needsReheating` | `boolean` | no | — |
| `allergens` | `string[]` | no | — |
| `photoUrls` | `string[]` | no | — |
| `collectionNotes` | `string` | no | max length 1000 |


### `POST` /api/v1/consolidated/contributions/{id}/approve-late

Approve late

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | no | max length 500 |


### `POST` /api/v1/consolidated/contributions/{id}/handover

Confirms the food physically moved. Calling it twice is a no-op.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/consolidated/contributions/{id}/reject-late

Reject late

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | no | max length 500 |


### `POST` /api/v1/consolidated/contributions/{id}/withdraw

Withdraw

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | no | max length 500 |


### `GET` /api/v1/consolidated/sites/{siteId}/open-collections

Collections this site can still list food into.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |


## ConsolidatedGroups

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/consolidated/groups` | Bearer | List |
| `POST` | `/api/v1/consolidated/groups` | Bearer | Create |
| `GET` | `/api/v1/consolidated/groups/eligible-sites` | Bearer | Sites the caller could add — active, in their organisation, in reach. |
| `GET` | `/api/v1/consolidated/groups/eligible-users` | Bearer | Org members, flagged with whether they could be made a manager. |
| `GET` | `/api/v1/consolidated/groups/{groupId}/charity-options` | Bearer | Preferred charities picker (SPEC §9.1, BR1, BR2, BR12). |
| `GET` | `/api/v1/consolidated/groups/{id}` | Bearer | Get |
| `PATCH` | `/api/v1/consolidated/groups/{id}` | Bearer | Update |
| `DELETE` | `/api/v1/consolidated/groups/{id}` | Bearer | Archives rather than deletes — collections already run are history. |
| `PUT` | `/api/v1/consolidated/groups/{id}/members` | Bearer | Set members |
| `POST` | `/api/v1/consolidated/groups/{id}/points` | Bearer | Add point |
| `PATCH` | `/api/v1/consolidated/groups/{id}/points/{pointId}` | Bearer | Update point |
| `POST` | `/api/v1/consolidated/groups/{id}/restore` | Bearer | Undo an archive: the group is active again with its sites, points and people. |
| `GET` | `/api/v1/consolidated/groups/{id}/schedules` | Bearer | List schedules |
| `POST` | `/api/v1/consolidated/groups/{id}/schedules` | Bearer | Create schedule |
| `PUT` | `/api/v1/consolidated/groups/{id}/sites` | Bearer | The full intended site list — anything left out is removed. |


### `GET` /api/v1/consolidated/groups

List

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `includeArchived` | query | no | boolean |
| `search` | query | no | string |


### `POST` /api/v1/consolidated/groups

Create

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | yes | max length 120 |
| `description` | `string` | no | max length 500 |
| `hostSiteId` | `number` | yes | — |
| `siteIds` | `number[]` | yes | min 1 item(s) |
| `timezone` | `string` | no | max length 80 |
| `collectionPoint` | `CollectionPointDto` | yes | — |
| `collectionPoint.name` | `string` | yes | max length 120 |
| `collectionPoint.address` | `string` | yes | max length 250 |
| `collectionPoint.postcode` | `string` | no | max length 20 |
| `collectionPoint.lat` | `number` | yes | — |
| `collectionPoint.lng` | `number` | yes | — |
| `collectionPoint.directions` | `string` | no | max length 500 |
| `members` | `GroupMemberDto[]` | no | — |
| `members[].userId` | `number` | yes | — |
| `members[].role` | `MANAGER | RECEIVER` | yes | — |


### `GET` /api/v1/consolidated/groups/eligible-sites

Sites the caller could add — active, in their organisation, in reach.

**Auth:** Bearer token required


### `GET` /api/v1/consolidated/groups/eligible-users

Org members, flagged with whether they could be made a manager.

**Auth:** Bearer token required


### `GET` /api/v1/consolidated/groups/{groupId}/charity-options

Preferred charities picker (SPEC §9.1, BR1, BR2, BR12).

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `groupId` | path | yes | number |
| `pointId` | query | no | number |
| `q` | query | no | string |
| `siteIds` | query | no | number[] |


### `GET` /api/v1/consolidated/groups/{id}

Get

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `PATCH` /api/v1/consolidated/groups/{id}

Update

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | no | max length 120 |
| `description` | `string` | no | max length 500 |
| `hostSiteId` | `number` | no | — |
| `timezone` | `string` | no | max length 80 |


### `DELETE` /api/v1/consolidated/groups/{id}

Archives rather than deletes — collections already run are history.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `PUT` /api/v1/consolidated/groups/{id}/members

Set members

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `members` | `GroupMemberDto[]` | yes | — |
| `members[].userId` | `number` | yes | — |
| `members[].role` | `MANAGER | RECEIVER` | yes | — |


### `POST` /api/v1/consolidated/groups/{id}/points

Add point

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | yes | max length 120 |
| `address` | `string` | yes | max length 250 |
| `postcode` | `string` | no | max length 20 |
| `lat` | `number` | yes | — |
| `lng` | `number` | yes | — |
| `directions` | `string` | no | max length 500 |


### `PATCH` /api/v1/consolidated/groups/{id}/points/{pointId}

Update point

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |
| `pointId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | no | max length 120 |
| `address` | `string` | no | max length 250 |
| `postcode` | `string` | no | max length 20 |
| `lat` | `number` | no | — |
| `lng` | `number` | no | — |
| `directions` | `string` | no | max length 500 |
| `isDefault` | `boolean` | no | — |
| `isActive` | `boolean` | no | — |


### `POST` /api/v1/consolidated/groups/{id}/restore

Undo an archive: the group is active again with its sites, points and people.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `GET` /api/v1/consolidated/groups/{id}/schedules

List schedules

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/consolidated/groups/{id}/schedules

Create schedule

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `collectionPointId` | `number` | yes | — |
| `method` | `SITE_DROP_OFF | INTERNAL_COLLECTION` | yes | — |
| `recurrence` | `ONE_OFF | DAILY | WEEKLY | SELECTED_WEEKDAYS | CUSTOM_DATES` | yes | — |
| `startDate` | `string` | yes | — |
| `endDate` | `string` | no | — |
| `daysOfWeek` | `number[]` | no | — |
| `customDates` | `string[]` | no | — |
| `opensDaysBefore` | `number` | no | min 0, max 30 |
| `submissionsCloseTime` | `string` | yes | — |
| `handoverStartTime` | `string` | yes | — |
| `handoverEndTime` | `string` | yes | — |
| `pickupStartTime` | `string` | yes | — |
| `pickupEndTime` | `string` | yes | — |
| `contactName` | `string` | yes | max length 120 |
| `contactPhone` | `string` | yes | max length 30 |
| `instructions` | `string` | no | max length 1000 |
| `suitabilityNotes` | `string` | yes | max length 1000 |
| `participatingSiteIds` | `number[]` | no | — |
| `collectorMode` | `ANY_NEARBY | PREFERRED_FIRST` | no | — |
| `preferredCharitySiteIds` | `number[]` | no | max 20 items |
| `rememberForGroup` | `boolean` | no | — |


### `PUT` /api/v1/consolidated/groups/{id}/sites

The full intended site list — anything left out is removed.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteIds` | `number[]` | yes | min 1 item(s) |
| `hostSiteId` | `number` | no | — |


## ConsolidatedInvitations

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/consolidated/invitations` | Bearer | Pending invitations this user can answer. |
| `POST` | `/api/v1/consolidated/invitations/{id}/accept` | Bearer | Accept |
| `POST` | `/api/v1/consolidated/invitations/{id}/decline` | Bearer | Decline |


### `GET` /api/v1/consolidated/invitations

Pending invitations this user can answer.

**Auth:** Bearer token required


### `POST` /api/v1/consolidated/invitations/{id}/accept

Accept

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/consolidated/invitations/{id}/decline

Decline

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | no | max length 500 |


## ConsolidatedReports

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/consolidated/reports/collections` | Bearer | One row per collection, paged. |
| `GET` | `/api/v1/consolidated/reports/summary` | Bearer | Listed, verified, accepted, rejected and unavailable, per site. |


### `GET` /api/v1/consolidated/reports/collections

One row per collection, paged.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `from` | query | no | string |
| `to` | query | no | string |
| `groupId` | query | no | number |
| `siteId` | query | no | number |
| `page` | query | no | number |
| `pageSize` | query | no | number |


### `GET` /api/v1/consolidated/reports/summary

Listed, verified, accepted, rejected and unavailable, per site.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `from` | query | no | string |
| `to` | query | no | string |
| `groupId` | query | no | number |
| `siteId` | query | no | number |
| `page` | query | no | number |
| `pageSize` | query | no | number |


## ConsolidatedViews

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/consolidated/change-requests` | Bearer | SPEC spelling of `GET /collections/:id/change-requests`. |
| `GET` | `/api/v1/consolidated/collections` | Bearer | Every collection the caller runs or receives for, by tab. |
| `GET` | `/api/v1/consolidated/collections/{id}/audit` | Bearer | Audit |
| `GET` | `/api/v1/consolidated/contributions/by-listing/{listingId}` | Bearer | Contribution by listing |
| `GET` | `/api/v1/consolidated/contributions/{id}` | Bearer | Contribution |
| `GET` | `/api/v1/consolidated/schedules/{id}` | Bearer | Schedule |


### `GET` /api/v1/consolidated/change-requests

SPEC spelling of `GET /collections/:id/change-requests`.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `collectionId` | query | yes | number |


### `GET` /api/v1/consolidated/collections

Every collection the caller runs or receives for, by tab.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `tab` | query | no | overdue | upcoming | active | past |
| `groupId` | query | no | number |
| `page` | query | no | number |
| `limit` | query | no | number |


### `GET` /api/v1/consolidated/collections/{id}/audit

Audit

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `GET` /api/v1/consolidated/contributions/by-listing/{listingId}

Contribution by listing

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `listingId` | path | yes | number |


### `GET` /api/v1/consolidated/contributions/{id}

Contribution

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `GET` /api/v1/consolidated/schedules/{id}

Schedule

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


## Driver

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/drivers/live` | Bearer | Go live |
| `DELETE` | `/api/v1/drivers/live` | Bearer | Go offline |
| `POST` | `/api/v1/drivers/pickup/accept` | Bearer | Accept pickup |
| `POST` | `/api/v1/drivers/pickup/decline-available` | Bearer | Driver declines a broadcast "pickup available" alert (no assignment row yet). |
| `GET` | `/api/v1/drivers/pickups` | Bearer | Get my pickups |
| `POST` | `/api/v1/drivers/pickups/assign` | Bearer | Assign driver |
| `GET` | `/api/v1/drivers/pickups/{id}` | Bearer | Get pickup details |
| `POST` | `/api/v1/drivers/pickups/{id}/complete` | Bearer | Complete pickup |
| `PATCH` | `/api/v1/drivers/pickups/{id}/respond` | Bearer | Respond to assignment |
| `PATCH` | `/api/v1/drivers/pickups/{id}/status` | Bearer | Update status |
| `GET` | `/api/v1/drivers/site/{siteId}/drivers` | Bearer | All drivers for a site with online/offline status. |
| `GET` | `/api/v1/drivers/site/{siteId}/live` | Bearer | List drivers currently live on a site (for charity/farmer assignment UI). |
| `GET` | `/api/v1/drivers/unclaimed-claims` | Bearer | Claims owned by the org that still need a driver (assign dropdown). |


### `POST` /api/v1/drivers/live

Go live

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteId` | `number` | yes | — |
| `lat` | `number` | yes | min -90, max 90 |
| `lng` | `number` | yes | min -180, max 180 |
| `vehicleType` | `string` | no | — |


### `DELETE` /api/v1/drivers/live

Go offline

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteId` | `number` | yes | — |


### `POST` /api/v1/drivers/pickup/accept

Accept pickup

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `claimId` | `number` | yes | — |
| `listingId` | `number` | yes | — |


### `POST` /api/v1/drivers/pickup/decline-available

Driver declines a broadcast "pickup available" alert (no assignment row yet).

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `claimId` | `number` | yes | — |


### `GET` /api/v1/drivers/pickups

Get my pickups

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `filter` | query | no | string |


### `POST` /api/v1/drivers/pickups/assign

Assign driver

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `claimId` | `number` | yes | — |
| `listingId` | `number` | yes | — |
| `driverId` | `number` | yes | — |


### `GET` /api/v1/drivers/pickups/{id}

Get pickup details

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/drivers/pickups/{id}/complete

Complete pickup

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `notes` | `string` | no | — |
| `rating` | `number` | no | min 1, max 5 |


### `PATCH` /api/v1/drivers/pickups/{id}/respond

Respond to assignment

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `accept` | `boolean` | yes | — |


### `PATCH` /api/v1/drivers/pickups/{id}/status

Update status

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `status` | `CANCELLED | ASSIGNED | ACCEPTED | EN_ROUTE | ARRIVED | COLLECTED` | yes | — |


### `GET` /api/v1/drivers/site/{siteId}/drivers

All drivers for a site with online/offline status.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |


### `GET` /api/v1/drivers/site/{siteId}/live

List drivers currently live on a site (for charity/farmer assignment UI).

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |


### `GET` /api/v1/drivers/unclaimed-claims

Claims owned by the org that still need a driver (assign dropdown).

**Auth:** Bearer token required


## Enterprise · Activation (public)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/enterprise/invitations/{token}` | Public | What the activation screen shows before the password form: the Enterprise |
| `POST` | `/api/v1/enterprise/invitations/{token}/accept` | Public | Creates the account with the user's own password and marks it Active. |


### `GET` /api/v1/enterprise/invitations/{token}

What the activation screen shows before the password form: the Enterprise

**Auth:** Public — no token

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `token` | path | yes | string |


### `POST` /api/v1/enterprise/invitations/{token}/accept

Creates the account with the user's own password and marks it Active.

**Auth:** Public — no token

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `token` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `password` | `string` | yes | min length 10, max length 128 |
| `acceptTerms` | `boolean` | yes | — |


## Enterprise · Contracts & Invoices (admin)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/enterprise/admin/contracts` | Bearer | List contracts |
| `POST` | `/api/v1/enterprise/admin/contracts` | Bearer | Create contract |
| `GET` | `/api/v1/enterprise/admin/contracts/{organisationId}` | Bearer | Get contract |
| `PATCH` | `/api/v1/enterprise/admin/contracts/{organisationId}` | Bearer | Update contract |
| `GET` | `/api/v1/enterprise/admin/invoices` | Bearer | List invoices |
| `POST` | `/api/v1/enterprise/admin/invoices/generate` | Bearer | Raise an invoice now rather than waiting for the cron. |
| `GET` | `/api/v1/enterprise/admin/invoices/{id}` | Bearer | Get invoice |
| `POST` | `/api/v1/enterprise/admin/invoices/{id}/cancel` | Bearer | Cancel invoice |
| `POST` | `/api/v1/enterprise/admin/invoices/{id}/mark-paid` | Bearer | Records an offline payment — bank transfer reference, cheque, etc. |


### `GET` /api/v1/enterprise/admin/contracts

List contracts

**Auth:** Bearer token required


### `POST` /api/v1/enterprise/admin/contracts

Create contract

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `organisationId` | `number` | yes | — |
| `ratePerSite` | `number` | yes | min 0 |
| `currency` | `string` | no | max length 3 |
| `billingFrequency` | `MONTHLY | ANNUAL | QUARTERLY` | no | — |
| `contractedSiteCount` | `number` | no | — |
| `taxRatePercent` | `number` | no | min 0 |
| `startDate` | `string` | yes | — |
| `endDate` | `string` | no | — |
| `paymentTermsDays` | `number` | no | min 0 |
| `notes` | `string` | no | max length 2000 |


### `GET` /api/v1/enterprise/admin/contracts/{organisationId}

Get contract

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |


### `PATCH` /api/v1/enterprise/admin/contracts/{organisationId}

Update contract

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `ratePerSite` | `number` | no | min 0 |
| `billingFrequency` | `MONTHLY | ANNUAL | QUARTERLY` | no | — |
| `contractedSiteCount` | `number` | no | — |
| `taxRatePercent` | `number` | no | min 0 |
| `endDate` | `string` | no | — |
| `status` | `ACTIVE | EXPIRED | DRAFT | TERMINATED` | no | — |
| `paymentTermsDays` | `number` | no | min 0 |
| `notes` | `string` | no | max length 2000 |


### `GET` /api/v1/enterprise/admin/invoices

List invoices

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | query | no | string |
| `status` | query | no | string |


### `POST` /api/v1/enterprise/admin/invoices/generate

Raise an invoice now rather than waiting for the cron.

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `organisationId` | `number` | yes | — |
| `periodStart` | `string` | no | — |


### `GET` /api/v1/enterprise/admin/invoices/{id}

Get invoice

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/enterprise/admin/invoices/{id}/cancel

Cancel invoice

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/enterprise/admin/invoices/{id}/mark-paid

Records an offline payment — bank transfer reference, cheque, etc.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `paymentReference` | `string` | yes | max length 120 |
| `paidAt` | `string` | no | — |
| `notes` | `string` | no | max length 2000 |


## Enterprise · Invitations

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/enterprise/invites` | Bearer | List |
| `DELETE` | `/api/v1/enterprise/invites/{invitationId}` | Bearer | Revoke |
| `POST` | `/api/v1/enterprise/invites/{invitationId}/resend` | Bearer | Resend |


### `GET` /api/v1/enterprise/invites

List

**Auth:** Bearer token required


### `DELETE` /api/v1/enterprise/invites/{invitationId}

Revoke

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `invitationId` | path | yes | number |


### `POST` /api/v1/enterprise/invites/{invitationId}/resend

Resend

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `invitationId` | path | yes | number |


## Enterprise · Invoices (customer)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/enterprise/invoices` | Bearer | List mine |


### `GET` /api/v1/enterprise/invoices

List mine

**Auth:** Bearer token required


## Enterprise · Organisation Profile

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/enterprise/profile` | Bearer | Returns editable and read-only fields separately, so the UI can lock the latter. |
| `PATCH` | `/api/v1/enterprise/profile` | Bearer | Update |


### `GET` /api/v1/enterprise/profile

Returns editable and read-only fields separately, so the UI can lock the latter.

**Auth:** Bearer token required


### `PATCH` /api/v1/enterprise/profile

Update

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `enterpriseName` | `string` | no | max length 160 |
| `primaryContactName` | `string` | no | max length 120 |
| `primaryContactEmail` | `string (email)` | no | — |
| `primaryContactPhone` | `string` | no | max length 30 |
| `logoUrl` | `string` | no | max length 500 |
| `timezone` | `string` | no | max length 80 |
| `measurementUnit` | `METRIC | IMPERIAL` | no | — |


## Enterprise · Provisioning (Saveful admin)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/admin/enterprise` | Bearer | List |
| `GET` | `/api/v1/admin/enterprise/audit` | Bearer | List audit |
| `GET` | `/api/v1/admin/enterprise/connections` | Bearer | Connections |
| `GET` | `/api/v1/admin/enterprise/dashboard` | Bearer | Dashboard |
| `POST` | `/api/v1/admin/enterprise/logo` | Bearer | Upload logo |
| `POST` | `/api/v1/admin/enterprise/provision` | Bearer | Creates the Enterprise and invites its first Super Admin. |
| `GET` | `/api/v1/admin/enterprise/sites` | Bearer | List sites |
| `GET` | `/api/v1/admin/enterprise/users` | Bearer | List all users |
| `GET` | `/api/v1/admin/enterprise/{organisationId}` | Bearer | Get one |
| `GET` | `/api/v1/admin/enterprise/{organisationId}/audit` | Bearer | List organisation audit |
| `POST` | `/api/v1/admin/enterprise/{organisationId}/invites/{invitationId}/resend` | Bearer | Sends a fresh link for a pending or expired invitation. The old link stops working. |
| `PATCH` | `/api/v1/admin/enterprise/{organisationId}/provisioning` | Bearer | Account status, country, timezone, currency and units. |
| `POST` | `/api/v1/admin/enterprise/{organisationId}/sites/{siteId}/users` | Bearer | Invite site user |
| `GET` | `/api/v1/admin/enterprise/{organisationId}/structure` | Bearer | Get structure |
| `GET` | `/api/v1/admin/enterprise/{organisationId}/users` | Bearer | List users |
| `POST` | `/api/v1/admin/enterprise/{organisationId}/users` | Bearer | Invite user |
| `PATCH` | `/api/v1/admin/enterprise/{organisationId}/users/{userId}/role` | Bearer | Set user role |


### `GET` /api/v1/admin/enterprise

List

**Auth:** Bearer token required


### `GET` /api/v1/admin/enterprise/audit

List audit

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `search` | query | no | string |
| `area` | query | no | string |
| `organisationId` | query | no | number |
| `limit` | query | no | any |
| `page` | query | no | any |


### `GET` /api/v1/admin/enterprise/connections

Connections

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `from` | query | no | string |
| `to` | query | no | string |
| `organisationId` | query | no | number |


### `GET` /api/v1/admin/enterprise/dashboard

Dashboard

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `from` | query | no | string |
| `to` | query | no | string |
| `organisationId` | query | no | number |
| `orgType` | query | no | string |
| `pathway` | query | no | string |
| `country` | query | no | string |
| `role` | query | no | string |
| `accountStatus` | query | no | string |


### `POST` /api/v1/admin/enterprise/logo

Upload logo

**Auth:** Bearer token required


### `POST` /api/v1/admin/enterprise/provision

Creates the Enterprise and invites its first Super Admin.

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `enterpriseName` | `string` | yes | max length 160 |
| `enterpriseId` | `string` | no | max length 40 |
| `address` | `string` | yes | max length 200 |
| `country` | `string` | yes | max length 80 |
| `timezone` | `string` | yes | max length 80 |
| `currency` | `string` | no | max length 3 |
| `measurementUnit` | `METRIC | IMPERIAL` | no | — |
| `region` | `IN | US | AU` | no | — |
| `logoUrl` | `string` | no | max length 500 |
| `adminFirstName` | `string` | yes | max length 80 |
| `adminLastName` | `string` | yes | max length 80 |
| `adminEmail` | `string (email)` | yes | — |
| `adminMobile` | `string` | no | max length 30 |


### `GET` /api/v1/admin/enterprise/sites

List sites

**Auth:** Bearer token required


### `GET` /api/v1/admin/enterprise/users

List all users

**Auth:** Bearer token required


### `GET` /api/v1/admin/enterprise/{organisationId}

Get one

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |


### `GET` /api/v1/admin/enterprise/{organisationId}/audit

List organisation audit

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `search` | query | no | string |
| `area` | query | no | string |
| `limit` | query | no | any |
| `page` | query | no | any |


### `POST` /api/v1/admin/enterprise/{organisationId}/invites/{invitationId}/resend

Sends a fresh link for a pending or expired invitation. The old link stops working.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `invitationId` | path | yes | number |


### `PATCH` /api/v1/admin/enterprise/{organisationId}/provisioning

Account status, country, timezone, currency and units.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `accountStatus` | `ACTIVE | PENDING | CLOSED | SUSPENDED` | no | — |
| `country` | `string` | no | max length 80 |
| `timezone` | `string` | no | max length 80 |
| `currency` | `string` | no | max length 3 |
| `measurementUnit` | `METRIC | IMPERIAL` | no | — |


### `POST` /api/v1/admin/enterprise/{organisationId}/sites/{siteId}/users

Invite site user

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `siteId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `firstName` | `string` | yes | max length 80 |
| `lastName` | `string` | yes | max length 80 |
| `email` | `string (email)` | yes | — |
| `mobile` | `string` | no | max length 30 |


### `GET` /api/v1/admin/enterprise/{organisationId}/structure

Get structure

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |


### `GET` /api/v1/admin/enterprise/{organisationId}/users

List users

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |


### `POST` /api/v1/admin/enterprise/{organisationId}/users

Invite user

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `firstName` | `string` | yes | max length 80 |
| `lastName` | `string` | yes | max length 80 |
| `email` | `string (email)` | yes | — |
| `mobile` | `string` | no | max length 30 |
| `role` | `SUPER_ADMIN | ENTERPRISE_ADMIN | GROUP_ADMIN | CLUSTER_ADMIN | SITE_ADMIN | SITE_USER` | yes | — |
| `scopes` | `ScopeGrantDto[]` | no | — |
| `scopes[].scopeType` | `ENTERPRISE | SITE | GROUP | CLUSTER | TERRITORY` | yes | — |
| `scopes[].scopeId` | `number` | no | — |
| `siteAdminForSiteId` | `number` | no | — |


### `PATCH` /api/v1/admin/enterprise/{organisationId}/users/{userId}/role

Set user role

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `userId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `role` | `SUPER_ADMIN | ENTERPRISE_ADMIN | GROUP_ADMIN | CLUSTER_ADMIN | SITE_ADMIN | SITE_USER` | yes | — |
| `siteIds` | `number[]` | no | — |


## Enterprise · Reporting

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/enterprise/reports/breakdown` | Bearer | One level down from the Enterprise — impact per group. |
| `GET` | `/api/v1/enterprise/reports/clusters/{id}/breakdown` | Bearer | Cluster breakdown |
| `GET` | `/api/v1/enterprise/reports/clusters/{id}/impact` | Bearer | Cluster impact |
| `GET` | `/api/v1/enterprise/reports/dashboard` | Bearer | Dashboard |
| `GET` | `/api/v1/enterprise/reports/groups/{id}/breakdown` | Bearer | Group breakdown |
| `GET` | `/api/v1/enterprise/reports/groups/{id}/impact` | Bearer | Group impact |
| `GET` | `/api/v1/enterprise/reports/impact` | Bearer | Enterprise impact |
| `GET` | `/api/v1/enterprise/reports/sites/rankings` | Bearer | Site league table plus active / inactive / never-used / deactivated counts. |
| `GET` | `/api/v1/enterprise/reports/sites/{id}/impact` | Bearer | Site impact |
| `GET` | `/api/v1/enterprise/reports/territories/{id}/impact` | Bearer | Territory impact |


### `GET` /api/v1/enterprise/reports/breakdown

One level down from the Enterprise — impact per group.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `startDate` | query | no | string |
| `endDate` | query | no | string |


### `GET` /api/v1/enterprise/reports/clusters/{id}/breakdown

Cluster breakdown

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |
| `startDate` | query | no | string |
| `endDate` | query | no | string |


### `GET` /api/v1/enterprise/reports/clusters/{id}/impact

Cluster impact

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |
| `startDate` | query | no | string |
| `endDate` | query | no | string |


### `GET` /api/v1/enterprise/reports/dashboard

Dashboard

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `startDate` | query | no | string |
| `endDate` | query | no | string |


### `GET` /api/v1/enterprise/reports/groups/{id}/breakdown

Group breakdown

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |
| `startDate` | query | no | string |
| `endDate` | query | no | string |


### `GET` /api/v1/enterprise/reports/groups/{id}/impact

Group impact

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |
| `startDate` | query | no | string |
| `endDate` | query | no | string |


### `GET` /api/v1/enterprise/reports/impact

Enterprise impact

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `startDate` | query | no | string |
| `endDate` | query | no | string |


### `GET` /api/v1/enterprise/reports/sites/rankings

Site league table plus active / inactive / never-used / deactivated counts.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `scopeType` | query | no | string |
| `scopeId` | query | no | string |
| `startDate` | query | no | string |
| `endDate` | query | no | string |


### `GET` /api/v1/enterprise/reports/sites/{id}/impact

Site impact

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |
| `startDate` | query | no | string |
| `endDate` | query | no | string |


### `GET` /api/v1/enterprise/reports/territories/{id}/impact

Territory impact

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |
| `startDate` | query | no | string |
| `endDate` | query | no | string |


## Enterprise · Roles & Permissions

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/enterprise/roles` | Bearer | List |


### `GET` /api/v1/enterprise/roles

List

**Auth:** Bearer token required


## Enterprise · Sites (Saveful admin)

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/admin/enterprise/{organisationId}/sites` | Bearer | Create site |
| `PATCH` | `/api/v1/admin/enterprise/{organisationId}/sites/{siteId}` | Bearer | Update site |
| `POST` | `/api/v1/admin/enterprise/{organisationId}/sites/{siteId}/assign-admin` | Bearer | Assign existing site admin |
| `PATCH` | `/api/v1/admin/enterprise/{organisationId}/sites/{siteId}/status` | Bearer | Deactivate or reactivate a site. Unlike DELETE /sites/:id, everyone keeps their access. |


### `POST` /api/v1/admin/enterprise/{organisationId}/sites

Create site

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteName` | `string` | yes | max length 160 |
| `address` | `string` | yes | — |
| `postcode` | `string` | no | max length 20 |
| `siteCode` | `string` | no | max length 40 |
| `contactName` | `string` | no | max length 120 |
| `contactEmail` | `string (email)` | no | — |
| `phoneNumber` | `string` | no | max length 30 |
| `latitude` | `number` | yes | — |
| `longitude` | `number` | yes | — |
| `collectionDays` | `mon | tue | wed | thu | fri | sat | sun[]` | no | — |
| `collectionStartTime` | `string` | no | — |
| `collectionEndTime` | `string` | no | — |
| `collectionInstructions` | `string` | no | max length 500 |
| `timezone` | `string` | no | max length 80 |
| `groupId` | `number` | no | — |
| `clusterId` | `number` | no | — |
| `territoryId` | `number` | no | — |


### `PATCH` /api/v1/admin/enterprise/{organisationId}/sites/{siteId}

Update site

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `siteId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteName` | `string` | no | max length 160 |
| `address` | `string` | no | — |
| `postcode` | `string` | no | max length 20 |
| `siteCode` | `string` | no | max length 40 |
| `contactName` | `string` | no | — |
| `contactEmail` | `string (email)` | no | — |
| `phoneNumber` | `string` | no | — |
| `latitude` | `number` | no | — |
| `longitude` | `number` | no | — |
| `collectionDays` | `mon | tue | wed | thu | fri | sat | sun[]` | no | — |
| `collectionStartTime` | `string` | no | — |
| `collectionEndTime` | `string` | no | — |
| `collectionInstructions` | `string` | no | max length 500 |
| `timezone` | `string` | no | max length 80 |
| `groupId` | `number` | no | — |
| `clusterId` | `number` | no | — |
| `territoryId` | `number` | no | — |


### `POST` /api/v1/admin/enterprise/{organisationId}/sites/{siteId}/assign-admin

Assign existing site admin

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `siteId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `userId` | `number` | yes | — |


### `PATCH` /api/v1/admin/enterprise/{organisationId}/sites/{siteId}/status

Deactivate or reactivate a site. Unlike DELETE /sites/:id, everyone keeps their access.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organisationId` | path | yes | number |
| `siteId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `isActive` | `boolean` | yes | — |


## Enterprise · Structure

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/enterprise/clusters` | Bearer | List clusters |
| `POST` | `/api/v1/enterprise/clusters` | Bearer | Create cluster |
| `DELETE` | `/api/v1/enterprise/clusters/sites/{siteId}` | Bearer | Unassign site from cluster |
| `GET` | `/api/v1/enterprise/clusters/{id}` | Bearer | Get cluster |
| `PATCH` | `/api/v1/enterprise/clusters/{id}` | Bearer | Update cluster |
| `DELETE` | `/api/v1/enterprise/clusters/{id}` | Bearer | Delete cluster |
| `POST` | `/api/v1/enterprise/clusters/{id}/deactivate` | Bearer | Deactivate cluster |
| `POST` | `/api/v1/enterprise/clusters/{id}/reactivate` | Bearer | Reactivate cluster |
| `POST` | `/api/v1/enterprise/clusters/{id}/sites` | Bearer | Assign sites to cluster |
| `GET` | `/api/v1/enterprise/groups` | Bearer | List groups |
| `POST` | `/api/v1/enterprise/groups` | Bearer | Create group |
| `DELETE` | `/api/v1/enterprise/groups/sites/{siteId}` | Bearer | Unassign site from group |
| `GET` | `/api/v1/enterprise/groups/{id}` | Bearer | Get group |
| `PATCH` | `/api/v1/enterprise/groups/{id}` | Bearer | Update group |
| `DELETE` | `/api/v1/enterprise/groups/{id}` | Bearer | Refused where history or sites exist — deactivate those instead. |
| `POST` | `/api/v1/enterprise/groups/{id}/deactivate` | Bearer | Retires a group without touching the sites in it. |
| `POST` | `/api/v1/enterprise/groups/{id}/reactivate` | Bearer | Reactivate group |
| `POST` | `/api/v1/enterprise/groups/{id}/sites` | Bearer | Assign sites to group |
| `GET` | `/api/v1/enterprise/structure` | Bearer | All three dimensions side by side, plus what is unplaced in each. |
| `GET` | `/api/v1/enterprise/territories` | Bearer | List territories |
| `POST` | `/api/v1/enterprise/territories` | Bearer | Create territory |
| `DELETE` | `/api/v1/enterprise/territories/sites/{siteId}` | Bearer | Unassign site from territory |
| `GET` | `/api/v1/enterprise/territories/{id}` | Bearer | Get territory |
| `PATCH` | `/api/v1/enterprise/territories/{id}` | Bearer | Update territory |
| `DELETE` | `/api/v1/enterprise/territories/{id}` | Bearer | Delete territory |
| `POST` | `/api/v1/enterprise/territories/{id}/deactivate` | Bearer | Deactivate territory |
| `POST` | `/api/v1/enterprise/territories/{id}/reactivate` | Bearer | Reactivate territory |
| `POST` | `/api/v1/enterprise/territories/{id}/sites` | Bearer | Assign sites to territory |


### `GET` /api/v1/enterprise/clusters

List clusters

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `includeInactive` | query | no | boolean |
| `search` | query | no | string |


### `POST` /api/v1/enterprise/clusters

Create cluster

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | yes | max length 120 |
| `code` | `string` | no | max length 40 |
| `description` | `string` | no | max length 500 |


### `DELETE` /api/v1/enterprise/clusters/sites/{siteId}

Unassign site from cluster

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |


### `GET` /api/v1/enterprise/clusters/{id}

Get cluster

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `PATCH` /api/v1/enterprise/clusters/{id}

Update cluster

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | no | max length 120 |
| `code` | `string` | no | max length 40 |
| `description` | `string` | no | max length 500 |


### `DELETE` /api/v1/enterprise/clusters/{id}

Delete cluster

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/enterprise/clusters/{id}/deactivate

Deactivate cluster

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/enterprise/clusters/{id}/reactivate

Reactivate cluster

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/enterprise/clusters/{id}/sites

Assign sites to cluster

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteIds` | `number[]` | yes | min 1 item(s) |


### `GET` /api/v1/enterprise/groups

List groups

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `includeInactive` | query | no | boolean |
| `search` | query | no | string |


### `POST` /api/v1/enterprise/groups

Create group

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | yes | max length 120 |
| `code` | `string` | no | max length 40 |
| `description` | `string` | no | max length 500 |


### `DELETE` /api/v1/enterprise/groups/sites/{siteId}

Unassign site from group

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |


### `GET` /api/v1/enterprise/groups/{id}

Get group

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `PATCH` /api/v1/enterprise/groups/{id}

Update group

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | no | max length 120 |
| `code` | `string` | no | max length 40 |
| `description` | `string` | no | max length 500 |


### `DELETE` /api/v1/enterprise/groups/{id}

Refused where history or sites exist — deactivate those instead.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/enterprise/groups/{id}/deactivate

Retires a group without touching the sites in it.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/enterprise/groups/{id}/reactivate

Reactivate group

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/enterprise/groups/{id}/sites

Assign sites to group

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteIds` | `number[]` | yes | min 1 item(s) |


### `GET` /api/v1/enterprise/structure

All three dimensions side by side, plus what is unplaced in each.

**Auth:** Bearer token required


### `GET` /api/v1/enterprise/territories

List territories

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `includeInactive` | query | no | boolean |
| `search` | query | no | string |


### `POST` /api/v1/enterprise/territories

Create territory

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | yes | max length 120 |
| `code` | `string` | no | max length 40 |
| `description` | `string` | no | max length 500 |


### `DELETE` /api/v1/enterprise/territories/sites/{siteId}

Unassign site from territory

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |


### `GET` /api/v1/enterprise/territories/{id}

Get territory

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `PATCH` /api/v1/enterprise/territories/{id}

Update territory

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | no | max length 120 |
| `code` | `string` | no | max length 40 |
| `description` | `string` | no | max length 500 |


### `DELETE` /api/v1/enterprise/territories/{id}

Delete territory

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/enterprise/territories/{id}/deactivate

Deactivate territory

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/enterprise/territories/{id}/reactivate

Reactivate territory

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `POST` /api/v1/enterprise/territories/{id}/sites

Assign sites to territory

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteIds` | `number[]` | yes | min 1 item(s) |


## Enterprise · Users

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/enterprise/users` | Bearer | Everyone in the Enterprise — members and people still on an invitation — |
| `POST` | `/api/v1/enterprise/users` | Bearer | Invite |
| `POST` | `/api/v1/enterprise/users/sites/{siteId}/users` | Bearer | Site user for one site. Organisation owner or that site's admin. |
| `GET` | `/api/v1/enterprise/users/{userId}` | Bearer | Get |
| `PATCH` | `/api/v1/enterprise/users/{userId}` | Bearer | Update |
| `POST` | `/api/v1/enterprise/users/{userId}/activate` | Bearer | Activate |
| `POST` | `/api/v1/enterprise/users/{userId}/deactivate` | Bearer | Deactivate |
| `POST` | `/api/v1/enterprise/users/{userId}/resend-invite` | Bearer | Reissues an activation link for a member. No password is ever set here. |
| `PUT` | `/api/v1/enterprise/users/{userId}/scopes` | Bearer | Replaces the user's scope grants wholesale. |


### `GET` /api/v1/enterprise/users

Everyone in the Enterprise — members and people still on an invitation —

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `page` | query | no | number |
| `pageSize` | query | no | number |
| `search` | query | no | string |
| `role` | query | no | SUPER_ADMIN | ENTERPRISE_ADMIN | GROUP_ADMIN | CLUSTER_ADMIN | SITE_ADMIN | SITE_USER |
| `status` | query | no | ACTIVE | INVITED | DEACTIVATED |
| `scopeType` | query | no | ENTERPRISE | SITE | GROUP | CLUSTER | TERRITORY |
| `scopeId` | query | no | number |


### `POST` /api/v1/enterprise/users

Invite

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `firstName` | `string` | yes | max length 80 |
| `lastName` | `string` | yes | max length 80 |
| `email` | `string (email)` | yes | — |
| `mobile` | `string` | no | max length 30 |
| `role` | `SUPER_ADMIN | ENTERPRISE_ADMIN | GROUP_ADMIN | CLUSTER_ADMIN | SITE_ADMIN | SITE_USER` | yes | — |
| `scopes` | `ScopeGrantDto[]` | no | — |
| `scopes[].scopeType` | `ENTERPRISE | SITE | GROUP | CLUSTER | TERRITORY` | yes | — |
| `scopes[].scopeId` | `number` | no | — |
| `siteAdminForSiteId` | `number` | no | — |


### `POST` /api/v1/enterprise/users/sites/{siteId}/users

Site user for one site. Organisation owner or that site's admin.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `firstName` | `string` | yes | max length 80 |
| `lastName` | `string` | yes | max length 80 |
| `email` | `string (email)` | yes | — |
| `mobile` | `string` | no | max length 30 |


### `GET` /api/v1/enterprise/users/{userId}

Get

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |


### `PATCH` /api/v1/enterprise/users/{userId}

Update

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `firstName` | `string` | no | — |
| `lastName` | `string` | no | — |
| `mobile` | `string` | no | — |
| `role` | `SUPER_ADMIN | ENTERPRISE_ADMIN | GROUP_ADMIN | CLUSTER_ADMIN | SITE_ADMIN | SITE_USER` | no | — |


### `POST` /api/v1/enterprise/users/{userId}/activate

Activate

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |


### `POST` /api/v1/enterprise/users/{userId}/deactivate

Deactivate

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |


### `POST` /api/v1/enterprise/users/{userId}/resend-invite

Reissues an activation link for a member. No password is ever set here.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |


### `PUT` /api/v1/enterprise/users/{userId}/scopes

Replaces the user's scope grants wholesale.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `scopes` | `ScopeGrantDto[]` | yes | — |
| `scopes[].scopeType` | `ENTERPRISE | SITE | GROUP | CLUSTER | TERRITORY` | yes | — |
| `scopes[].scopeId` | `number` | no | — |


## Farmer & Consumer

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/farmer-consumer/users` | Bearer | List users |
| `POST` | `/api/v1/farmer-consumer/users` | Bearer | Add member |
| `GET` | `/api/v1/farmer-consumer/users/{userId}` | Bearer | Get user |
| `PATCH` | `/api/v1/farmer-consumer/users/{userId}` | Bearer | Update user |
| `DELETE` | `/api/v1/farmer-consumer/users/{userId}` | Bearer | Delete user |
| `POST` | `/api/v1/farmer-consumer/users/{userId}/activate` | Bearer | Activate user |
| `POST` | `/api/v1/farmer-consumer/users/{userId}/deactivate` | Bearer | Deactivate user |
| `POST` | `/api/v1/farmer-consumer/users/{userId}/resend-invite` | Bearer | Resend invite |


### `GET` /api/v1/farmer-consumer/users

List users

**Auth:** Bearer token required


### `POST` /api/v1/farmer-consumer/users

Add member

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `firstName` | `string` | yes | — |
| `lastName` | `string` | yes | — |
| `email` | `string (email)` | yes | — |
| `mobile` | `string` | no | — |
| `role` | `ADMIN | TEAM_MEMBER | DRIVER` | yes | — |
| `password` | `string` | yes | min length 8 |
| `canClaimPickupsDirectly` | `boolean` | no | — |


### `GET` /api/v1/farmer-consumer/users/{userId}

Get user

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |


### `PATCH` /api/v1/farmer-consumer/users/{userId}

Update user

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `firstName` | `string` | no | — |
| `lastName` | `string` | no | — |
| `mobile` | `string` | no | — |
| `canClaimPickupsDirectly` | `boolean` | no | — |


### `DELETE` /api/v1/farmer-consumer/users/{userId}

Delete user

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |


### `POST` /api/v1/farmer-consumer/users/{userId}/activate

Activate user

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |


### `POST` /api/v1/farmer-consumer/users/{userId}/deactivate

Deactivate user

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |


### `POST` /api/v1/farmer-consumer/users/{userId}/resend-invite

Resend invite

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `userId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `newPassword` | `string` | yes | min length 8 |


## Food Listings

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/food-listings` | Bearer | Create |
| `GET` | `/api/v1/food-listings/nearby` | Bearer | Available Food feed — pull-based nearby listings. |
| `GET` | `/api/v1/food-listings/notifications` | Bearer | Get notification inbox |
| `PATCH` | `/api/v1/food-listings/notifications/read-all` | Bearer | Mark all read |
| `PATCH` | `/api/v1/food-listings/notifications/{id}/read` | Bearer | Mark read |
| `GET` | `/api/v1/food-listings/org/{orgId}` | Bearer | Get by org |
| `POST` | `/api/v1/food-listings/photos` | Bearer | Presign photo |
| `GET` | `/api/v1/food-listings/recent` | Bearer | Get recent |
| `GET` | `/api/v1/food-listings/site` | Bearer | Get listing by site id |
| `GET` | `/api/v1/food-listings/{id}` | Bearer | Get one |
| `DELETE` | `/api/v1/food-listings/{id}` | Bearer | Cancel |


### `POST` /api/v1/food-listings

Create

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `idempotency-key` | header | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `foodRecord` | `any` | no | — |
| `siteId` | `number` | yes | — |
| `listingType` | `HUMAN | ANIMAL | BOTH` | yes | — |
| `pickupAddress` | `string` | yes | — |
| `pickupPostcode` | `string` | no | — |
| `pickupLat` | `number` | yes | — |
| `pickupLng` | `number` | yes | — |
| `bestBefore` | `string` | yes | — |
| `pickupFromTime` | `string` | no | — |
| `pickupByTime` | `string` | no | — |
| `needsRefrigeration` | `boolean` | no | — |
| `needsAmbient` | `boolean` | no | — |
| `needsFreezer` | `boolean` | no | — |
| `needsHot` | `boolean` | no | — |
| `needsReheating` | `boolean` | no | — |
| `isSafeForDonation` | `boolean` | no | — |
| `allergens` | `string[]` | no | — |
| `collectionNotes` | `string` | no | max length 300 |
| `photoUrls` | `string[]` | no | — |
| `foodItems` | `CreateFoodItemDto[]` | yes | — |
| `foodItems[].name` | `string` | yes | — |
| `foodItems[].totalQtyKg` | `number` | yes | min 1 |
| `foodItems[].unit` | `string` | no | — |
| `foodItems[].category` | `string` | no | — |


### `GET` /api/v1/food-listings/nearby

Available Food feed — pull-based nearby listings.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `radiusKm` | query | no | number |
| `limit` | query | no | any |
| `page` | query | no | any |


### `GET` /api/v1/food-listings/notifications

Get notification inbox

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `limit` | query | no | any |
| `page` | query | no | any |


### `PATCH` /api/v1/food-listings/notifications/read-all

Mark all read

**Auth:** Bearer token required


### `PATCH` /api/v1/food-listings/notifications/{id}/read

Mark read

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `GET` /api/v1/food-listings/org/{orgId}

Get by org

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `orgId` | path | yes | number |
| `status` | query | no | string |
| `fresh` | query | no | string |
| `limit` | query | no | any |
| `page` | query | no | any |


### `POST` /api/v1/food-listings/photos

Presign photo

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `contentType` | `string` | yes | — |


### `GET` /api/v1/food-listings/recent

Get recent

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `limit` | query | no | any |
| `page` | query | no | any |


### `GET` /api/v1/food-listings/site

Get listing by site id

**Auth:** Bearer token required


### `GET` /api/v1/food-listings/{id}

Get one

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `DELETE` /api/v1/food-listings/{id}

Cancel

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


## Geo Search

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/geo/nearby-charities` | Bearer | Get nearby charities |


### `GET` /api/v1/geo/nearby-charities

Get nearby charities

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `lat` | query | yes | number |
| `lng` | query | yes | number |
| `radiusKm` | query | yes | number |
| `region` | query | yes | string |


## Health

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1` | Public | Get hello |


### `GET` /api/v1

Get hello

**Auth:** Public — no token


## Health

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/health` | Public | Get health |


### `GET` /api/v1/health

Get health

**Auth:** Public — no token


## Impact

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/impact/organisations/{orgId}` | Bearer | Get org impact |
| `GET` | `/api/v1/impact/organisations/{orgId}/range` | Bearer | Get org impact by range |
| `GET` | `/api/v1/impact/organisations/{orgId}/recipients` | Bearer | Partner organisations for the period: who a business donated to, how many |
| `GET` | `/api/v1/impact/organisations/{orgId}/top-foods` | Bearer | Get top foods |
| `GET` | `/api/v1/impact/sites/{siteId}` | Bearer | Get site impact |
| `GET` | `/api/v1/impact/sites/{siteId}/range` | Bearer | Get site impact by range |
| `GET` | `/api/v1/impact/sites/{siteId}/recipients` | Bearer | Get recipients by site |
| `GET` | `/api/v1/impact/sites/{siteId}/top-foods` | Bearer | Get top foods by site |


### `GET` /api/v1/impact/organisations/{orgId}

Get org impact

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `orgId` | path | yes | number |
| `period` | query | no | week | month | year | lifetime |


### `GET` /api/v1/impact/organisations/{orgId}/range

Get org impact by range

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `orgId` | path | yes | number |
| `startDate` | query | yes | string |
| `endDate` | query | no | string |


### `GET` /api/v1/impact/organisations/{orgId}/recipients

Partner organisations for the period: who a business donated to, how many

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `orgId` | path | yes | number |
| `startDate` | query | no | string |
| `endDate` | query | no | string |


### `GET` /api/v1/impact/organisations/{orgId}/top-foods

Get top foods

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `orgId` | path | yes | number |
| `startDate` | query | no | string |
| `endDate` | query | no | string |


### `GET` /api/v1/impact/sites/{siteId}

Get site impact

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |
| `period` | query | no | week | month | year | lifetime |


### `GET` /api/v1/impact/sites/{siteId}/range

Get site impact by range

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |
| `startDate` | query | yes | string |
| `endDate` | query | no | string |


### `GET` /api/v1/impact/sites/{siteId}/recipients

Get recipients by site

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |
| `startDate` | query | no | string |
| `endDate` | query | no | string |


### `GET` /api/v1/impact/sites/{siteId}/top-foods

Get top foods by site

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |
| `startDate` | query | no | string |
| `endDate` | query | no | string |


## Make Food Count — Insights

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/mfc/home-impact` | Bearer | The four numbers the app shows on the home screen. |
| `GET` | `/api/v1/mfc/insights` | Bearer | MFC insights (SPEC §7). Also `savers` (Savers S11b, R-MFC-03): Savers outcomes beside the MFC figures |
| `GET` | `/api/v1/mfc/insights/filters` | Bearer | Filter options, each site carrying its group, cluster and territory. |
| `GET` | `/api/v1/mfc/insights/sources/{source}` | Bearer | The same payload, narrowed to one source. |


### `GET` /api/v1/mfc/home-impact

The four numbers the app shows on the home screen.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | query | no | number |


### `GET` /api/v1/mfc/insights

MFC insights (SPEC §7). Also `savers` (Savers S11b, R-MFC-03): Savers outcomes beside the MFC figures

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `from` | query | yes | string |
| `to` | query | yes | string |
| `groupId` | query | no | number |
| `territoryId` | query | no | number |
| `clusterId` | query | no | number |
| `siteId` | query | no | number |


### `GET` /api/v1/mfc/insights/filters

Filter options, each site carrying its group, cluster and territory.

**Auth:** Bearer token required


### `GET` /api/v1/mfc/insights/sources/{source}

The same payload, narrowed to one source.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `source` | path | yes | OVERPRODUCTION | SPOILAGE | PREPARATION | PLATE_SCRAPS |
| `from` | query | yes | string |
| `to` | query | yes | string |
| `groupId` | query | no | number |
| `territoryId` | query | no | number |
| `clusterId` | query | no | number |
| `siteId` | query | no | number |


## Make Food Count — Records

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/mfc/records` | Bearer | List |
| `POST` | `/api/v1/mfc/records` | Bearer | Idempotent on `clientRequestId` — a retried submit returns the first record. |
| `GET` | `/api/v1/mfc/records/{id}` | Bearer | Get |
| `PATCH` | `/api/v1/mfc/records/{id}` | Bearer | Patch |
| `DELETE` | `/api/v1/mfc/records/{id}` | Bearer | Discard a draft. Refused for saved records and for drafts with any listing. |
| `GET` | `/api/v1/mfc/records/{id}/events` | Bearer | The audit trail, for the site administrator view. |
| `PUT` | `/api/v1/mfc/records/{id}/lines` | Bearer | The full set of lines. Anything left out is soft-deleted. |
| `GET` | `/api/v1/mfc/records/{id}/listing-prefill` | Bearer | What the listing screen opens with, by kind, net of anything already listed. |
| `POST` | `/api/v1/mfc/records/{id}/save` | Bearer | Save |


### `GET` /api/v1/mfc/records

List

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | query | no | number |
| `status` | query | no | DRAFT | SAVED |
| `from` | query | no | string |
| `to` | query | no | string |
| `cursor` | query | no | number |
| `limit` | query | no | number |


### `POST` /api/v1/mfc/records

Idempotent on `clientRequestId` — a retried submit returns the first record.

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteId` | `number` | yes | — |
| `clientRequestId` | `string` | yes | max length 100 |
| `sources` | `OVERPRODUCTION | SPOILAGE | PREPARATION | PLATE_SCRAPS[]` | yes | min 1 item(s) |
| `recordedAt` | `string` | no | — |


### `GET` /api/v1/mfc/records/{id}

Get

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `PATCH` /api/v1/mfc/records/{id}

Patch

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `version` | `number` | yes | — |
| `sources` | `OVERPRODUCTION | SPOILAGE | PREPARATION | PLATE_SCRAPS[]` | no | min 1 item(s) |
| `recordedAt` | `string` | no | — |


### `DELETE` /api/v1/mfc/records/{id}

Discard a draft. Refused for saved records and for drafts with any listing.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `GET` /api/v1/mfc/records/{id}/events

The audit trail, for the site administrator view.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `PUT` /api/v1/mfc/records/{id}/lines

The full set of lines. Anything left out is soft-deleted.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `version` | `number` | yes | — |
| `lines` | `MfcLineDto[]` | yes | — |
| `lines[].clientKey` | `string` | yes | max length 100 |
| `lines[].source` | `OVERPRODUCTION | SPOILAGE | PREPARATION | PLATE_SCRAPS` | yes | — |
| `lines[].category` | `string` | yes | max length 60 |
| `lines[].subtype` | `string` | no | max length 60 |
| `lines[].description` | `string` | no | max length 80 |
| `lines[].qtyKg` | `number` | yes | min 0.01, max 500 |
| `lines[].fitForHumans` | `boolean` | no | — |


### `GET` /api/v1/mfc/records/{id}/listing-prefill

What the listing screen opens with, by kind, net of anything already listed.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |
| `kind` | query | yes | EDIBLE | NON_EDIBLE |


### `POST` /api/v1/mfc/records/{id}/save

Save

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `version` | `number` | yes | — |


## Make Food Count — Taxonomy

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/mfc/taxonomy` | Bearer | Taxonomy |


### `GET` /api/v1/mfc/taxonomy

Taxonomy

**Auth:** Bearer token required


## Module billing

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/billing/modules/switch` | Bearer | Move to module billing: confirm=false previews (plan vs modules), confirm=true switches from the 1st |


### `POST` /api/v1/billing/modules/switch

Move to module billing: confirm=false previews (plan vs modules), confirm=true switches from the 1st

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `confirm` | `boolean` | no | — |


## Module billing (admin)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/admin/billing/past-due` | Bearer | Organisations whose subscription payment failed (PAST_DUE), for follow-up |
| `POST` | `/api/v1/admin/organisations/{orgId}/billing/modules-switch` | Bearer | Move an organisation to module billing on its request (confirm=false previews) |
| `PUT` | `/api/v1/admin/sites/{siteId}/billing-code` | Bearer | Set a site's billing code (printed on its invoice lines); empty clears it |


### `GET` /api/v1/admin/billing/past-due

Organisations whose subscription payment failed (PAST_DUE), for follow-up

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `page` | query | no | number |
| `pageSize` | query | no | number |


### `POST` /api/v1/admin/organisations/{orgId}/billing/modules-switch

Move an organisation to module billing on its request (confirm=false previews)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `orgId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | yes | min length 3, max length 500 |
| `confirm` | `boolean` | no | — |


### `PUT` /api/v1/admin/sites/{siteId}/billing-code

Set a site's billing code (printed on its invoice lines); empty clears it

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `billingCode` | `string` | yes | max length 40 |
| `reason` | `string` | yes | min length 3, max length 500 |


## Notification

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/notifications` | Bearer | Get notifications |
| `POST` | `/api/v1/notifications/dispatch/{id}` | Bearer | Dispatch notification |
| `GET` | `/api/v1/notifications/ping` | Public | Ping |
| `POST` | `/api/v1/notifications/queue/drain` | Bearer | Drain queue |
| `POST` | `/api/v1/notifications/queue/retry-failed` | Bearer | Retry failed |
| `GET` | `/api/v1/notifications/queue/stats` | Bearer | Get queue stats |
| `POST` | `/api/v1/notifications/send` | Bearer | Send notification |
| `GET` | `/api/v1/notifications/stats` | Bearer | Get stats |
| `POST` | `/api/v1/notifications/token` | Bearer | Register token |
| `DELETE` | `/api/v1/notifications/token` | Bearer | Unregister token |
| `DELETE` | `/api/v1/notifications/tokens/all` | Bearer | Unregister all tokens |
| `GET` | `/api/v1/notifications/{id}` | Bearer | Get notification |


### `GET` /api/v1/notifications

Get notifications

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `page` | query | no | string |
| `limit` | query | no | string |
| `status` | query | no | string |


### `POST` /api/v1/notifications/dispatch/{id}

Dispatch notification

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `GET` /api/v1/notifications/ping

Ping

**Auth:** Public — no token


### `POST` /api/v1/notifications/queue/drain

Drain queue

**Auth:** Bearer token required


### `POST` /api/v1/notifications/queue/retry-failed

Retry failed

**Auth:** Bearer token required


### `GET` /api/v1/notifications/queue/stats

Get queue stats

**Auth:** Bearer token required


### `POST` /api/v1/notifications/send

Send notification

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `title` | `string` | yes | max length 200 |
| `body` | `string` | yes | max length 4096 |
| `data` | `object` | no | — |
| `deepLink` | `string` | no | — |
| `imageUrl` | `string` | no | — |
| `priority` | `low | normal | high` | no | — |
| `targetUserIds` | `string[]` | no | — |
| `isBroadcast` | `boolean` | no | — |
| `scheduledAt` | `string` | no | — |
| `targetPlatform` | `all | ios | android` | no | — |
| `targetApp` | `business | driver` | no | — |


### `GET` /api/v1/notifications/stats

Get stats

**Auth:** Bearer token required


### `POST` /api/v1/notifications/token

Register token

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `token` | `string` | yes | — |
| `platform` | `ios | android` | yes | — |
| `tokenType` | `apns | fcm | expo` | yes | — |
| `tokenMode` | `prod | dev` | no | — |
| `appVersion` | `string` | no | — |
| `appBuild` | `string` | no | — |
| `appBundle` | `string` | no | — |
| `targetApp` | `business | driver` | no | — |


### `DELETE` /api/v1/notifications/token

Unregister token

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `token` | `string` | yes | — |


### `DELETE` /api/v1/notifications/tokens/all

Unregister all tokens

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `targetApp` | query | no | string |


### `GET` /api/v1/notifications/{id}

Get notification

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


## Organization

| Method | Path | Auth | Description |
|---|---|---|---|
| `PATCH` | `/api/v1/organization/ccordinates/{organizationId}` | Bearer | Members of the organisation only (R-SEC-05). Callers: Saveful-Business, Saveful-enterPrise business portal. |
| `PATCH` | `/api/v1/organization/{orgId}` | Bearer | Update organization |


### `PATCH` /api/v1/organization/ccordinates/{organizationId}

Members of the organisation only (R-SEC-05). Callers: Saveful-Business, Saveful-enterPrise business portal.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `organizationId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `longitude` | `number` | yes | — |
| `latitude` | `number` | yes | — |


### `PATCH` /api/v1/organization/{orgId}

Update organization

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `orgId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `brandName` | `string` | no | — |
| `registrationNumber` | `string` | no | — |
| `venueType` | `CAFE_RESTAURANT | BAKERY | CATERER | GROCERY_STORE | FOOD_TRUCK | CATERING_SERVICE | HOTEL | WEDDING_VENUE | CLOUD_KITCHEN | FARM | PRODUCE_MARKET_GARDEN | LIVESTOCK_FARM | MIXED_FARM | ORCHARD | PROCESSING_FACILITY | OTHER` | no | — |


## Savers activation

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/savers/activation` | Bearer | Activation checklist: business details, payout account, food safety, sites, terms |
| `POST` | `/api/v1/savers/activation/activate` | Bearer | Accept the terms and activate Saveful Savers (R-ACT-01/02); also re-accepts new terms |
| `POST` | `/api/v1/savers/activation/food-safety` | Bearer | Food safety declaration, insurance confirmation and food registrations per state |
| `POST` | `/api/v1/savers/activation/payout-link` | Bearer | Stripe Connect onboarding link; returns to the app (APP) or portal (PORTAL) |
| `PUT` | `/api/v1/savers/activation/sites` | Bearer | Sites selling on Savers (replaces the list) |
| `GET` | `/api/v1/savers/activation/stripe-return` | Public | Public 302 back to the app (savefulbusiness://…) or the portal after Stripe onboarding |
| `GET` | `/api/v1/savers/business-payment-method` | Bearer | The saved method: { brand, last4, expMonth, expYear } or null |
| `DELETE` | `/api/v1/savers/business-payment-method` | Bearer | Remove the saved method |
| `POST` | `/api/v1/savers/business-payment-method/setup` | Bearer | SetupIntent client secret; confirm it with Stripe in the app or portal |


### `GET` /api/v1/savers/activation

Activation checklist: business details, payout account, food safety, sites, terms

**Auth:** Bearer token required


### `POST` /api/v1/savers/activation/activate

Accept the terms and activate Saveful Savers (R-ACT-01/02); also re-accepts new terms

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `termsVersion` | `string` | yes | max length 100 |
| `accepted` | `boolean` | yes | — |


### `POST` /api/v1/savers/activation/food-safety

Food safety declaration, insurance confirmation and food registrations per state

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `foodRegistrations` | `SaversFoodRegistrationDto[]` | yes | — |
| `foodRegistrations[].state` | `ACT | NSW | NT | QLD | SA | TAS | VIC | WA` | yes | — |
| `foodRegistrations[].number` | `string` | yes | max length 64 |
| `insuranceConfirmed` | `True` | yes | — |
| `declarationText` | `string` | yes | max length 2000 |


### `POST` /api/v1/savers/activation/payout-link

Stripe Connect onboarding link; returns to the app (APP) or portal (PORTAL)

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `target` | `APP | PORTAL` | yes | — |


### `PUT` /api/v1/savers/activation/sites

Sites selling on Savers (replaces the list)

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteIds` | `number[]` | yes | max 1000 items |


### `GET` /api/v1/savers/activation/stripe-return

Public 302 back to the app (savefulbusiness://…) or the portal after Stripe onboarding

**Auth:** Public — no token

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `target` | query | yes | APP | PORTAL |
| `result` | query | yes | RETURN | REFRESH |


### `GET` /api/v1/savers/business-payment-method

The saved method: { brand, last4, expMonth, expYear } or null

**Auth:** Bearer token required


### `DELETE` /api/v1/savers/business-payment-method

Remove the saved method

**Auth:** Bearer token required


### `POST` /api/v1/savers/business-payment-method/setup

SetupIntent client secret; confirm it with Stripe in the app or portal

**Auth:** Bearer token required


## Savers admin

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/admin/savers/businesses` | Bearer | Businesses on Savers by activation status (SUSPENDED = suspended by Saveful); paginated |
| `POST` | `/api/v1/admin/savers/businesses/{orgId}/suspend` | Bearer | Suspend: blocks publishing and pauses the org's listings (ADMIN_SUSPENDED); paid orders stay collectable |
| `POST` | `/api/v1/admin/savers/businesses/{orgId}/unsuspend` | Bearer | Lift a suspension; listings Saveful paused are resumed when still valid |
| `GET` | `/api/v1/admin/savers/flags` | Bearer | Consumer flags (repeated no-shows or issues), OPEN by default; consumerRef only |
| `POST` | `/api/v1/admin/savers/flags/{id}/review` | Bearer | Mark a flag reviewed with a note (the note is the reason, 3–500 characters) |
| `GET` | `/api/v1/admin/savers/issues` | Bearer | Customer issues by status, newest first (photos as 15-minute links; no customer contact details) |
| `POST` | `/api/v1/admin/savers/issues/{id}/propose` | Bearer | Suggest a refund to the business (B24 shows it; status AWAITING_BUSINESS) |
| `POST` | `/api/v1/admin/savers/issues/{id}/resolve` | Bearer | Resolve with REFUND (refunded now) or NO_REFUND; the customer is told through sv1 |
| `GET` | `/api/v1/admin/savers/listings` | Bearer | Listings across Savers (`q` = name, organisation or listing id; `status`; `orgId`); newest first |
| `POST` | `/api/v1/admin/savers/listings/{id}/remove` | Bearer | Remove a listing (REMOVED); its open paid orders are cancelled by ADMIN with a full refund |
| `GET` | `/api/v1/admin/savers/markets` | Bearer | Markets with status LIVE | DRAFT | NOT_SET_UP and the version in effect |
| `GET` | `/api/v1/admin/savers/markets/{code}` | Bearer | One market: settings in effect, scheduled changes, and the $10 order preview |
| `GET` | `/api/v1/admin/savers/markets/{code}/history` | Bearer | D05 change history: every version with who, when, why and what changed, newest first |
| `POST` | `/api/v1/admin/savers/markets/{code}/settings` | Bearer | Schedule new settings (a new version, effective from a local date ≥ tomorrow); returns the $10 preview |
| `GET` | `/api/v1/admin/savers/orders` | Bearer | Find orders by full reference (SV-XXXXXX), short ref (#7Q2K) or order id; newest first |
| `GET` | `/api/v1/admin/savers/orders/{id}` | Bearer | Order detail: lines, refunds, timeline (OrderEvent, personal details removed) and outbox events to sv1 |
| `POST` | `/api/v1/admin/savers/orders/{id}/cancel` | Bearer | Cancel an order awaiting collection (by ADMIN), full refund of what is left |
| `POST` | `/api/v1/admin/savers/orders/{id}/refund` | Bearer | Refund part or all of what is left on a paid order (R-PAY-03/04) |
| `GET` | `/api/v1/admin/savers/overview` | Bearer | Marketplace KPIs per currency for a period, food outcomes, and what needs Saveful now |


### `GET` /api/v1/admin/savers/businesses

Businesses on Savers by activation status (SUSPENDED = suspended by Saveful); paginated

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `page` | query | no | number |
| `pageSize` | query | no | number |
| `status` | query | no | NOT_STARTED | PENDING_VERIFICATION | ACTIVE | SUSPENDED |
| `q` | query | no | string |


### `POST` /api/v1/admin/savers/businesses/{orgId}/suspend

Suspend: blocks publishing and pauses the org's listings (ADMIN_SUSPENDED); paid orders stay collectable

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `orgId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | no | min length 3, max length 500 |


### `POST` /api/v1/admin/savers/businesses/{orgId}/unsuspend

Lift a suspension; listings Saveful paused are resumed when still valid

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `orgId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | no | min length 3, max length 500 |


### `GET` /api/v1/admin/savers/flags

Consumer flags (repeated no-shows or issues), OPEN by default; consumerRef only

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `page` | query | no | number |
| `pageSize` | query | no | number |
| `status` | query | no | OPEN | REVIEWED |


### `POST` /api/v1/admin/savers/flags/{id}/review

Mark a flag reviewed with a note (the note is the reason, 3–500 characters)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `note` | `string` | no | min length 3, max length 500 |


### `GET` /api/v1/admin/savers/issues

Customer issues by status, newest first (photos as 15-minute links; no customer contact details)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `page` | query | no | number |
| `pageSize` | query | no | number |
| `status` | query | no | OPEN | AWAITING_BUSINESS | AWAITING_ADMIN | RESOLVED |


### `POST` /api/v1/admin/savers/issues/{id}/propose

Suggest a refund to the business (B24 shows it; status AWAITING_BUSINESS)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | no | min length 3, max length 500 |
| `refundMinor` | `number` | yes | min 1, max 100000000 |


### `POST` /api/v1/admin/savers/issues/{id}/resolve

Resolve with REFUND (refunded now) or NO_REFUND; the customer is told through sv1

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | no | min length 3, max length 500 |
| `resolution` | `REFUND | NO_REFUND` | yes | — |
| `refundMinor` | `number` | no | min 1, max 100000000 |
| `businessCaused` | `boolean` | yes | — |


### `GET` /api/v1/admin/savers/listings

Listings across Savers (`q` = name, organisation or listing id; `status`; `orgId`); newest first

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `page` | query | no | number |
| `pageSize` | query | no | number |
| `q` | query | no | string |
| `status` | query | no | DRAFT | SCHEDULED | LIVE | PAUSED | SOLD_OUT | ENDED | WITHDRAWN | REMOVED |
| `orgId` | query | no | number |


### `POST` /api/v1/admin/savers/listings/{id}/remove

Remove a listing (REMOVED); its open paid orders are cancelled by ADMIN with a full refund

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | no | min length 3, max length 500 |
| `businessCaused` | `boolean` | no | — |


### `GET` /api/v1/admin/savers/markets

Markets with status LIVE | DRAFT | NOT_SET_UP and the version in effect

**Auth:** Bearer token required


### `GET` /api/v1/admin/savers/markets/{code}

One market: settings in effect, scheduled changes, and the $10 order preview

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `code` | path | yes | string |


### `GET` /api/v1/admin/savers/markets/{code}/history

D05 change history: every version with who, when, why and what changed, newest first

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `code` | path | yes | string |


### `POST` /api/v1/admin/savers/markets/{code}/settings

Schedule new settings (a new version, effective from a local date ≥ tomorrow); returns the $10 preview

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `code` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | no | min length 3, max length 500 |
| `effectiveFrom` | `string` | yes | — |
| `commissionBps` | `number` | no | min 0, max 10000 |
| `donationEnabled` | `boolean` | no | — |
| `donationShareBps` | `number` | no | min 0, max 10000 |
| `donationRecipientName` | `string` | no | max length 120 |
| `estimatedFeeBps` | `number` | no | min 0, max 10000 |
| `estimatedFeeFixedMinor` | `number` | no | min 0, max 100000 |
| `cancellationCutoffMinutes` | `number` | no | min 1, max 10080 |
| `noShowGraceMinutes` | `number` | no | min 1, max 1440 |
| `reservationTtlSeconds` | `number` | no | min 60, max 3600 |
| `issueReportWindowHours` | `number` | no | min 1, max 720 |
| `purchaseLimitsEnabled` | `boolean` | no | — |
| `defaultMaxPerCustomer` | `number` | no | min 1, max 1000 |
| `minBagDiscountBps` | `number` | no | min 0, max 10000 |
| `minItemDiscountBps` | `number` | no | min 0, max 10000 |
| `minOrderTotalMinor` | `number` | no | min 0, max 10000000 |
| `noShowFlagThreshold` | `number` | no | min 1, max 1000 |
| `issueFlagThreshold` | `number` | no | min 1, max 1000 |
| `flagWindowDays` | `number` | no | min 1, max 3650 |
| `allergenLabels` | `SaversAllergenLabelDto[]` | no | — |
| `allergenLabels[].key` | `string` | yes | — |
| `allergenLabels[].label` | `string` | yes | max length 60 |
| `dateRules` | `SaversDateRulesDto` | no | — |
| `dateRules.noTimeUseByMeans` | `string` | yes | — |
| `status` | `DRAFT | LIVE | NOT_SET_UP` | no | — |


### `GET` /api/v1/admin/savers/orders

Find orders by full reference (SV-XXXXXX), short ref (#7Q2K) or order id; newest first

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `page` | query | no | number |
| `pageSize` | query | no | number |
| `q` | query | no | string |


### `GET` /api/v1/admin/savers/orders/{id}

Order detail: lines, refunds, timeline (OrderEvent, personal details removed) and outbox events to sv1

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |


### `POST` /api/v1/admin/savers/orders/{id}/cancel

Cancel an order awaiting collection (by ADMIN), full refund of what is left

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | no | min length 3, max length 500 |
| `businessCaused` | `boolean` | no | — |


### `POST` /api/v1/admin/savers/orders/{id}/refund

Refund part or all of what is left on a paid order (R-PAY-03/04)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |
| `idempotency-key` | header | yes | string |
| `Idempotency-Key` | header | no | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | no | min length 3, max length 500 |
| `amountMinor` | `number` | yes | min 1, max 100000000 |
| `businessCaused` | `boolean` | yes | — |


### `GET` /api/v1/admin/savers/overview

Marketplace KPIs per currency for a period, food outcomes, and what needs Saveful now

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `from` | query | no | string |
| `to` | query | no | string |
| `market` | query | no | string |


## Savers admin: modules & prices

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/admin/organisations/{orgId}/modules` | Bearer | Module switches and fee preview for one organisation |
| `PUT` | `/api/v1/admin/organisations/{orgId}/modules` | Bearer | Switch modules (reason required, audited) |
| `GET` | `/api/v1/admin/organisations/{orgId}/monthly-fee-preview` | Bearer | Monthly fee per site: current month vs from the 1st of next month |
| `GET` | `/api/v1/admin/organisations/{orgId}/prices` | Bearer | Prices, commission override and Sell More terms: current and scheduled |
| `POST` | `/api/v1/admin/organisations/{orgId}/prices` | Bearer | Schedule new prices from the 1st of a future month (append-only, audited) |


### `GET` /api/v1/admin/organisations/{orgId}/modules

Module switches and fee preview for one organisation

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `orgId` | path | yes | number |


### `PUT` /api/v1/admin/organisations/{orgId}/modules

Switch modules (reason required, audited)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `orgId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `org` | `OrgSwitchesDto` | no | — |
| `org.MFC` | `boolean` | no | — |
| `org.CONNECT` | `boolean` | no | — |
| `org.SAVERS` | `boolean` | no | — |
| `org.SELL_MORE` | `boolean` | no | — |
| `sites` | `SiteSwitchDto[]` | no | max 1000 items |
| `sites[].siteId` | `number` | yes | min 1 |
| `sites[].module` | `MFC | CONNECT | SAVERS | SELL_MORE` | yes | — |
| `sites[].enabled` | `boolean` | yes | — |
| `reason` | `string` | yes | max length 500 |


### `GET` /api/v1/admin/organisations/{orgId}/monthly-fee-preview

Monthly fee per site: current month vs from the 1st of next month

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `orgId` | path | yes | number |
| `asOf` | query | no | string |


### `GET` /api/v1/admin/organisations/{orgId}/prices

Prices, commission override and Sell More terms: current and scheduled

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `orgId` | path | yes | number |


### `POST` /api/v1/admin/organisations/{orgId}/prices

Schedule new prices from the 1st of a future month (append-only, audited)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `orgId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `items` | `PriceItemDto[]` | no | max 1000 items |
| `items[].priceKey` | `MFC | CONNECT | MFC_CONNECT | SELL_MORE` | yes | — |
| `items[].siteId` | `number` | no | min 1 |
| `items[].amountMinor` | `number` | yes | min 0, max 10000000 |
| `saversCommissionBpsOverride` | `number` | no | min 0, max 10000 |
| `sellMoreAgreement` | `SellMoreAgreementDto` | no | — |
| `sellMoreAgreement.monthlyFeeMinor` | `number` | yes | min 0, max 10000000 |
| `sellMoreAgreement.creditAgainstCommission` | `boolean` | yes | — |
| `sellMoreAgreement.commissionBps` | `number` | yes | min 0, max 10000 |
| `sellMoreAgreement.onboardingFeeMinor` | `number` | yes | min 0, max 10000000 |
| `effectiveFrom` | `string` | yes | — |
| `reason` | `string` | yes | max length 500 |


## Savers admin: outbox

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/admin/savers/outbox/{id}/replay` | Bearer | Re-send a DEAD outbox event (reason required, audited) |


### `POST` /api/v1/admin/savers/outbox/{id}/replay

Re-send a DEAD outbox event (reason required, audited)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | no | max length 500 |


## Savers admin: recalls

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/admin/savers/recalls` | Bearer | Saveful recalls a batch for an organisation (reason required). Listings of the batch that have not ended are REMOVED; paid orders with a line of the batch are alerted (outbox savers.recall.issued); those awaiting collection are cancelled with a full refund (reason RECALL). Audited. |


### `POST` /api/v1/admin/savers/recalls

Saveful recalls a batch for an organisation (reason required). Listings of the batch that have not ended are REMOVED; paid orders with a line of the batch are alerted (outbox savers.recall.issued); those awaiting collection are cancelled with a full refund (reason RECALL). Audited.

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `batchNumber` | `string` | yes | max length 100 |
| `productId` | `string` | no | max length 100 |
| `reason` | `string` | yes | max length 500 |
| `instructions` | `string` | yes | max length 1000 |
| `organisationId` | `number` | yes | min 1 |


## Savers collections

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/savers/collections` | Bearer | B11 collections for a site and local date: just collected, awaiting by window, after window |
| `GET` | `/api/v1/savers/collections/preparation` | Bearer | B12 preparation summary: outstanding paid quantities by window and product |
| `POST` | `/api/v1/savers/collections/verify-code` | Bearer | B13 verify a six-digit code at this site (never redeems; R-COL-03) |
| `POST` | `/api/v1/savers/orders/{orderId}/allow-late` | Bearer | B11.1 allow late collection: lateUntil = max(now, window end) + minutes (R-ORD-31); audited |
| `POST` | `/api/v1/savers/orders/{orderId}/handover` | Bearer | B14 hand over food: redeems as RETAILER_CODE; the consumer later acknowledges receipt (R-COL-04) |


### `GET` /api/v1/savers/collections

B11 collections for a site and local date: just collected, awaiting by window, after window

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | query | yes | number |
| `date` | query | no | string |


### `GET` /api/v1/savers/collections/preparation

B12 preparation summary: outstanding paid quantities by window and product

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | query | yes | number |
| `date` | query | no | string |


### `POST` /api/v1/savers/collections/verify-code

B13 verify a six-digit code at this site (never redeems; R-COL-03)

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteId` | `number` | yes | min 1 |
| `code` | `string` | yes | — |


### `POST` /api/v1/savers/orders/{orderId}/allow-late

B11.1 allow late collection: lateUntil = max(now, window end) + minutes (R-ORD-31); audited

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `orderId` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `minutes` | `15 | 30 | 60` | yes | — |


### `POST` /api/v1/savers/orders/{orderId}/handover

B14 hand over food: redeems as RETAILER_CODE; the consumer later acknowledges receipt (R-COL-04)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `orderId` | path | yes | string |
| `Idempotency-Key` | header | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteId` | `number` | yes | min 1 |


## Savers insights

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/savers/insights/customers` | Bearer | B21 unique buyers, first-time vs repeat (R-RPT-07), averages; aggregates only |
| `GET` | `/api/v1/savers/insights/donations` | Bearer | B23 completed Connect donations from Savers listings, newest first; paginated |
| `GET` | `/api/v1/savers/insights/overview` | Bearer | B17 overview: sales, retail value, sold/listed, bags/items, top sellers, buyers, net earnings, donated kg |
| `GET` | `/api/v1/savers/insights/sales-activity` | Bearer | B18 listed vs sold by day of week (DAY) or collection window (WINDOW), same cohort as B17 |
| `GET` | `/api/v1/savers/insights/top-sellers` | Bearer | B20 top 10 by quantity sold for kind=BAG (default) or ITEM |
| `GET` | `/api/v1/savers/insights/types` | Bearer | B19 Saver Bags vs Saver Items |
| `GET` | `/api/v1/savers/payments` | Bearer | B22/D02 net earnings, totals, Saveful donation line and payment history (final outcome in the period), newest first; `status` narrows the rows only; paginated |


### `GET` /api/v1/savers/insights/customers

B21 unique buyers, first-time vs repeat (R-RPT-07), averages; aggregates only

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | query | no | string |
| `from` | query | no | string |
| `to` | query | no | string |
| `state` | query | no | ACT | NSW | NT | QLD | SA | TAS | VIC | WA |
| `categoryKey` | query | no | string |
| `kind` | query | no | BAG | ITEM | ALL |
| `status` | query | no | PROCESSING | PAID | REFUNDED | PARTIALLY_REFUNDED | FAILED | ADJUSTED |
| `sort` | query | no | SALES | SELL_THROUGH | FOOD_SAVED |
| `prior` | query | no | boolean |
| `groupId` | query | no | number |
| `clusterId` | query | no | number |
| `territoryId` | query | no | number |


### `GET` /api/v1/savers/insights/donations

B23 completed Connect donations from Savers listings, newest first; paginated

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | query | no | string |
| `from` | query | no | string |
| `to` | query | no | string |
| `state` | query | no | ACT | NSW | NT | QLD | SA | TAS | VIC | WA |
| `categoryKey` | query | no | string |
| `kind` | query | no | BAG | ITEM | ALL |
| `status` | query | no | PROCESSING | PAID | REFUNDED | PARTIALLY_REFUNDED | FAILED | ADJUSTED |
| `sort` | query | no | SALES | SELL_THROUGH | FOOD_SAVED |
| `prior` | query | no | boolean |
| `groupId` | query | no | number |
| `clusterId` | query | no | number |
| `territoryId` | query | no | number |
| `page` | query | no | number |
| `pageSize` | query | no | number |


### `GET` /api/v1/savers/insights/overview

B17 overview: sales, retail value, sold/listed, bags/items, top sellers, buyers, net earnings, donated kg

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | query | no | string |
| `from` | query | no | string |
| `to` | query | no | string |
| `state` | query | no | ACT | NSW | NT | QLD | SA | TAS | VIC | WA |
| `categoryKey` | query | no | string |
| `kind` | query | no | BAG | ITEM | ALL |
| `status` | query | no | PROCESSING | PAID | REFUNDED | PARTIALLY_REFUNDED | FAILED | ADJUSTED |
| `sort` | query | no | SALES | SELL_THROUGH | FOOD_SAVED |
| `prior` | query | no | boolean |
| `groupId` | query | no | number |
| `clusterId` | query | no | number |
| `territoryId` | query | no | number |


### `GET` /api/v1/savers/insights/sales-activity

B18 listed vs sold by day of week (DAY) or collection window (WINDOW), same cohort as B17

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | query | no | string |
| `from` | query | no | string |
| `to` | query | no | string |
| `state` | query | no | ACT | NSW | NT | QLD | SA | TAS | VIC | WA |
| `categoryKey` | query | no | string |
| `kind` | query | no | BAG | ITEM | ALL |
| `status` | query | no | PROCESSING | PAID | REFUNDED | PARTIALLY_REFUNDED | FAILED | ADJUSTED |
| `sort` | query | no | SALES | SELL_THROUGH | FOOD_SAVED |
| `prior` | query | no | boolean |
| `groupId` | query | no | number |
| `clusterId` | query | no | number |
| `territoryId` | query | no | number |
| `view` | query | no | DAY | WINDOW |


### `GET` /api/v1/savers/insights/top-sellers

B20 top 10 by quantity sold for kind=BAG (default) or ITEM

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | query | no | string |
| `from` | query | no | string |
| `to` | query | no | string |
| `state` | query | no | ACT | NSW | NT | QLD | SA | TAS | VIC | WA |
| `categoryKey` | query | no | string |
| `kind` | query | no | BAG | ITEM | ALL |
| `status` | query | no | PROCESSING | PAID | REFUNDED | PARTIALLY_REFUNDED | FAILED | ADJUSTED |
| `sort` | query | no | SALES | SELL_THROUGH | FOOD_SAVED |
| `prior` | query | no | boolean |
| `groupId` | query | no | number |
| `clusterId` | query | no | number |
| `territoryId` | query | no | number |


### `GET` /api/v1/savers/insights/types

B19 Saver Bags vs Saver Items

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | query | no | string |
| `from` | query | no | string |
| `to` | query | no | string |
| `state` | query | no | ACT | NSW | NT | QLD | SA | TAS | VIC | WA |
| `categoryKey` | query | no | string |
| `kind` | query | no | BAG | ITEM | ALL |
| `status` | query | no | PROCESSING | PAID | REFUNDED | PARTIALLY_REFUNDED | FAILED | ADJUSTED |
| `sort` | query | no | SALES | SELL_THROUGH | FOOD_SAVED |
| `prior` | query | no | boolean |
| `groupId` | query | no | number |
| `clusterId` | query | no | number |
| `territoryId` | query | no | number |


### `GET` /api/v1/savers/payments

B22/D02 net earnings, totals, Saveful donation line and payment history (final outcome in the period), newest first; `status` narrows the rows only; paginated

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | query | no | string |
| `from` | query | no | string |
| `to` | query | no | string |
| `state` | query | no | ACT | NSW | NT | QLD | SA | TAS | VIC | WA |
| `categoryKey` | query | no | string |
| `kind` | query | no | BAG | ITEM | ALL |
| `status` | query | no | PROCESSING | PAID | REFUNDED | PARTIALLY_REFUNDED | FAILED | ADJUSTED |
| `sort` | query | no | SALES | SELL_THROUGH | FOOD_SAVED |
| `prior` | query | no | boolean |
| `groupId` | query | no | number |
| `clusterId` | query | no | number |
| `territoryId` | query | no | number |
| `page` | query | no | number |
| `pageSize` | query | no | number |


## Savers insights (portal)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/savers/insights/needs-attention` | Bearer | D01 needs attention: counts in scope as of now (period filters do not apply) |
| `GET` | `/api/v1/savers/insights/outcomes` | Bearer | D01 food by outcome (kg): sold to customers, sold to businesses, donated, recorded (MFC); `prior=true` adds `prior` |
| `GET` | `/api/v1/savers/insights/sites` | Bearer | D03 per-site performance and summary (multi-site organisations); `sort=SALES|SELL_THROUGH|FOOD_SAVED`; `prior=true` adds `prior` |
| `GET` | `/api/v1/savers/insights/{section}/export.csv` | Bearer | D-tab CSV export: overview | outcomes | sites | customers | donations | listings (same numbers as the JSON) |
| `GET` | `/api/v1/savers/payments/export.csv` | Bearer | D02 payments CSV: every row of the period (`status` narrows rows), same numbers as GET /savers/payments |


### `GET` /api/v1/savers/insights/needs-attention

D01 needs attention: counts in scope as of now (period filters do not apply)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | query | no | string |
| `from` | query | no | string |
| `to` | query | no | string |
| `state` | query | no | ACT | NSW | NT | QLD | SA | TAS | VIC | WA |
| `categoryKey` | query | no | string |
| `kind` | query | no | BAG | ITEM | ALL |
| `status` | query | no | PROCESSING | PAID | REFUNDED | PARTIALLY_REFUNDED | FAILED | ADJUSTED |
| `sort` | query | no | SALES | SELL_THROUGH | FOOD_SAVED |
| `prior` | query | no | boolean |
| `groupId` | query | no | number |
| `clusterId` | query | no | number |
| `territoryId` | query | no | number |


### `GET` /api/v1/savers/insights/outcomes

D01 food by outcome (kg): sold to customers, sold to businesses, donated, recorded (MFC); `prior=true` adds `prior`

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | query | no | string |
| `from` | query | no | string |
| `to` | query | no | string |
| `state` | query | no | ACT | NSW | NT | QLD | SA | TAS | VIC | WA |
| `categoryKey` | query | no | string |
| `kind` | query | no | BAG | ITEM | ALL |
| `status` | query | no | PROCESSING | PAID | REFUNDED | PARTIALLY_REFUNDED | FAILED | ADJUSTED |
| `sort` | query | no | SALES | SELL_THROUGH | FOOD_SAVED |
| `prior` | query | no | boolean |
| `groupId` | query | no | number |
| `clusterId` | query | no | number |
| `territoryId` | query | no | number |


### `GET` /api/v1/savers/insights/sites

D03 per-site performance and summary (multi-site organisations); `sort=SALES|SELL_THROUGH|FOOD_SAVED`; `prior=true` adds `prior`

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | query | no | string |
| `from` | query | no | string |
| `to` | query | no | string |
| `state` | query | no | ACT | NSW | NT | QLD | SA | TAS | VIC | WA |
| `categoryKey` | query | no | string |
| `kind` | query | no | BAG | ITEM | ALL |
| `status` | query | no | PROCESSING | PAID | REFUNDED | PARTIALLY_REFUNDED | FAILED | ADJUSTED |
| `sort` | query | no | SALES | SELL_THROUGH | FOOD_SAVED |
| `prior` | query | no | boolean |
| `groupId` | query | no | number |
| `clusterId` | query | no | number |
| `territoryId` | query | no | number |


### `GET` /api/v1/savers/insights/{section}/export.csv

D-tab CSV export: overview | outcomes | sites | customers | donations | listings (same numbers as the JSON)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `section` | path | yes | overview | outcomes | sites | customers | donations | listings |
| `siteId` | query | no | string |
| `from` | query | no | string |
| `to` | query | no | string |
| `state` | query | no | ACT | NSW | NT | QLD | SA | TAS | VIC | WA |
| `categoryKey` | query | no | string |
| `kind` | query | no | BAG | ITEM | ALL |
| `status` | query | no | PROCESSING | PAID | REFUNDED | PARTIALLY_REFUNDED | FAILED | ADJUSTED |
| `sort` | query | no | SALES | SELL_THROUGH | FOOD_SAVED |
| `prior` | query | no | boolean |
| `groupId` | query | no | number |
| `clusterId` | query | no | number |
| `territoryId` | query | no | number |


### `GET` /api/v1/savers/payments/export.csv

D02 payments CSV: every row of the period (`status` narrows rows), same numbers as GET /savers/payments

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | query | no | string |
| `from` | query | no | string |
| `to` | query | no | string |
| `state` | query | no | ACT | NSW | NT | QLD | SA | TAS | VIC | WA |
| `categoryKey` | query | no | string |
| `kind` | query | no | BAG | ITEM | ALL |
| `status` | query | no | PROCESSING | PAID | REFUNDED | PARTIALLY_REFUNDED | FAILED | ADJUSTED |
| `sort` | query | no | SALES | SELL_THROUGH | FOOD_SAVED |
| `prior` | query | no | boolean |
| `groupId` | query | no | number |
| `clusterId` | query | no | number |
| `territoryId` | query | no | number |


## Savers internal (sv1)

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/internal/savers/checkout` | Bearer | C07 create order (PENDING_PAYMENT, units reserved) + PaymentIntent (R-ORD-01..07) |
| `POST` | `/api/v1/internal/savers/consumers/anonymise` | Bearer | Account deletion (R-SEC-02): personal fields cleared, orders kept, upcoming orders cancelled per policy; a repeat returns the same |
| `GET` | `/api/v1/internal/savers/discover` | Bearer | C02 discovery cards within a radius (R-DSC-01..04) |
| `POST` | `/api/v1/internal/savers/invites/accept` | Bearer | C09.1 claim (once): the caller may collect; for a gift only they may, and the food is theirs (R-GFT-03, R-GFT-07) |
| `POST` | `/api/v1/internal/savers/invites/decline` | Bearer | C09.2 "No thanks", before acceptance (R-GFT-05); the purchaser is notified and can resend or collect |
| `GET` | `/api/v1/internal/savers/invites/resolve` | Bearer | C09 landing for a signed-in consumer: sender, message, food, shop, window. Never a price (R-GFT-03) |
| `POST` | `/api/v1/internal/savers/invites/{inviteId}/revoke` | Bearer | Purchaser revokes access (or "Collect it myself" after a decline); the order becomes self-collect. A repeat returns the current status |
| `GET` | `/api/v1/internal/savers/listings/{publicId}` | Bearer | C06A/C06B offer detail |
| `PUT` | `/api/v1/internal/savers/order-lines/{lineId}/rating` | Bearer | Five-fork rating of a collected line by its food recipient; editable (R-PST-02, CONTRACT C.8) |
| `GET` | `/api/v1/internal/savers/orders` | Bearer | C12 My Orders: ACTIVE / PAST / GIFTS (sent and received), with the C12 label; paginated (CONTRACT C.7) |
| `GET` | `/api/v1/internal/savers/orders/{publicId}` | Bearer | Order detail, role-aware: no money for a gift recipient; code only for an active authorisation holder (CONTRACT C.7) |
| `POST` | `/api/v1/internal/savers/orders/{publicId}/acknowledge-receipt` | Bearer | C11 "I received my food" after a staff handover (R-COL-04); idempotent |
| `POST` | `/api/v1/internal/savers/orders/{publicId}/cancel` | Bearer | C12.1 cancel by the purchaser: full refund, Saveful absorbs the fee (R-ORD-20); a repeat returns the same 200 |
| `GET` | `/api/v1/internal/savers/orders/{publicId}/cancel-preview` | Bearer | C12.1: can the purchaser cancel now, until when, and the refund (CONTRACT C.5) |
| `POST` | `/api/v1/internal/savers/orders/{publicId}/invites` | Bearer | C08B/C08C: share link for a nominee or a gift; revokes any previous invite and switches the order (R-GFT-01, R-GFT-08) |
| `POST` | `/api/v1/internal/savers/orders/{publicId}/issues` | Bearer | C12.2 report a problem (R-ORD-33): purchaser only, from payment until collectionEnd + issueReportWindowHours. One unresolved issue per order: a repeat returns it |
| `POST` | `/api/v1/internal/savers/orders/{publicId}/payment-status` | Bearer | C07.1 return: checks the PaymentIntent with the provider and confirms or fails the order (R-ORD-07) |
| `POST` | `/api/v1/internal/savers/orders/{publicId}/redeem` | Bearer | C10 swipe: atomic redemption (R-COL-05); exactly one of any concurrent redemptions wins |
| `GET` | `/api/v1/internal/savers/orders/{publicId}/status` | Bearer | C10 polling: live status and whether the caller can swipe now (CONTRACT C.4) |
| `GET` | `/api/v1/internal/savers/payment-methods` | Bearer | Account: the consumer’s saved cards (R-ORD-09). Not paginated (CONTRACT §C) |
| `DELETE` | `/api/v1/internal/savers/payment-methods/{id}` | Bearer | Account: remove a saved card (only the caller’s own) |
| `POST` | `/api/v1/internal/savers/sites/batch` | Bearer | C15 favourites: names and live offer counts for up to 100 shops |
| `GET` | `/api/v1/internal/savers/sites/{siteRef}` | Bearer | C15 shop detail and its live offers (ending soonest first) |
| `POST` | `/api/v1/internal/savers/uploads/presign` | Bearer | Presigned S3 PUT for one issue photo (5 minutes); private to the consumer |


### `POST` /api/v1/internal/savers/checkout

C07 create order (PENDING_PAYMENT, units reserved) + PaymentIntent (R-ORD-01..07)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |
| `Idempotency-Key` | header | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteRef` | `string` | yes | — |
| `lines` | `SaversCheckoutLineDto[]` | yes | min 1 item(s), max 10 items |
| `lines[].listingId` | `string` | yes | min length 1 |
| `lines[].quantity` | `number` | yes | min 1, max 99 |
| `fulfilmentType` | `SELF_COLLECT | NOMINATED_COLLECTOR | GIFT | DELIVERY` | yes | — |
| `termsAccepted` | `boolean` | yes | — |
| `saveCard` | `boolean` | yes | — |
| `expectedTotalMinor` | `number` | yes | min 0 |


### `POST` /api/v1/internal/savers/consumers/anonymise

Account deletion (R-SEC-02): personal fields cleared, orders kept, upcoming orders cancelled per policy; a repeat returns the same

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |


### `GET` /api/v1/internal/savers/discover

C02 discovery cards within a radius (R-DSC-01..04)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |
| `lat` | query | yes | number |
| `lng` | query | yes | number |
| `radiusKm` | query | no | number |
| `q` | query | no | string |
| `kind` | query | no | BAG | ITEM |
| `categories` | query | no | SANDWICHES_WRAPS | BAKERY | FRUIT_VEG | DAIRY_EGGS | MEAT_SEAFOOD | PREPARED_MEALS | PANTRY | DRINKS | OTHER[] |
| `foodType` | query | no | READY_TO_EAT | INGREDIENT | MIXED |
| `businessTypes` | query | no | Object[] |
| `collection` | query | no | NOW | TODAY | TOMORROW | ANY |
| `maxPriceMinor` | query | no | number |
| `minSavingPct` | query | no | number |
| `useBy` | query | no | ANY | TODAY | TOMORROW |
| `dietary` | query | no | VEGETARIAN | VEGAN | GLUTEN_FREE | DAIRY_FREE | HALAL[] |
| `siteRefs` | query | no | string[] |
| `sort` | query | no | NEAREST | ENDING_SOON | BIGGEST_SAVING | LOWEST_PRICE |
| `page` | query | no | number |
| `pageSize` | query | no | number |


### `POST` /api/v1/internal/savers/invites/accept

C09.1 claim (once): the caller may collect; for a gift only they may, and the food is theirs (R-GFT-03, R-GFT-07)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `token` | `string` | yes | max length 128 |


### `POST` /api/v1/internal/savers/invites/decline

C09.2 "No thanks", before acceptance (R-GFT-05); the purchaser is notified and can resend or collect

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `token` | `string` | yes | max length 128 |


### `GET` /api/v1/internal/savers/invites/resolve

C09 landing for a signed-in consumer: sender, message, food, shop, window. Never a price (R-GFT-03)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |
| `token` | query | yes | string |


### `POST` /api/v1/internal/savers/invites/{inviteId}/revoke

Purchaser revokes access (or "Collect it myself" after a decline); the order becomes self-collect. A repeat returns the current status

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |
| `inviteId` | path | yes | string |


### `GET` /api/v1/internal/savers/listings/{publicId}

C06A/C06B offer detail

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |
| `publicId` | path | yes | string |
| `lat` | query | no | number |
| `lng` | query | no | number |


### `PUT` /api/v1/internal/savers/order-lines/{lineId}/rating

Five-fork rating of a collected line by its food recipient; editable (R-PST-02, CONTRACT C.8)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |
| `lineId` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `score` | `number` | yes | min 1, max 5 |


### `GET` /api/v1/internal/savers/orders

C12 My Orders: ACTIVE / PAST / GIFTS (sent and received), with the C12 label; paginated (CONTRACT C.7)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |
| `scope` | query | yes | ACTIVE | PAST | GIFTS |
| `page` | query | no | number |
| `pageSize` | query | no | number |


### `GET` /api/v1/internal/savers/orders/{publicId}

Order detail, role-aware: no money for a gift recipient; code only for an active authorisation holder (CONTRACT C.7)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |
| `publicId` | path | yes | string |


### `POST` /api/v1/internal/savers/orders/{publicId}/acknowledge-receipt

C11 "I received my food" after a staff handover (R-COL-04); idempotent

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |
| `publicId` | path | yes | string |
| `Idempotency-Key` | header | yes | string |


### `POST` /api/v1/internal/savers/orders/{publicId}/cancel

C12.1 cancel by the purchaser: full refund, Saveful absorbs the fee (R-ORD-20); a repeat returns the same 200

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |
| `publicId` | path | yes | string |
| `Idempotency-Key` | header | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `string` | no | max length 500 |


### `GET` /api/v1/internal/savers/orders/{publicId}/cancel-preview

C12.1: can the purchaser cancel now, until when, and the refund (CONTRACT C.5)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |
| `publicId` | path | yes | string |


### `POST` /api/v1/internal/savers/orders/{publicId}/invites

C08B/C08C: share link for a nominee or a gift; revokes any previous invite and switches the order (R-GFT-01, R-GFT-08)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |
| `publicId` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `kind` | `NOMINEE | GIFT` | yes | — |
| `recipientName` | `string` | no | max length 80 |
| `message` | `string` | no | max length 150 |


### `POST` /api/v1/internal/savers/orders/{publicId}/issues

C12.2 report a problem (R-ORD-33): purchaser only, from payment until collectionEnd + issueReportWindowHours. One unresolved issue per order: a repeat returns it

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |
| `publicId` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `NOT_AS_DESCRIBED | MISSING_ITEMS | QUALITY_OR_SAFETY | SHOP_CLOSED_OR_NOT_FOUND | OTHER` | yes | — |
| `details` | `string` | yes | max length 1000 |
| `photoUploadIds` | `string[]` | no | max 3 items |


### `POST` /api/v1/internal/savers/orders/{publicId}/payment-status

C07.1 return: checks the PaymentIntent with the provider and confirms or fails the order (R-ORD-07)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |
| `publicId` | path | yes | string |


### `POST` /api/v1/internal/savers/orders/{publicId}/redeem

C10 swipe: atomic redemption (R-COL-05); exactly one of any concurrent redemptions wins

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |
| `publicId` | path | yes | string |
| `Idempotency-Key` | header | yes | string |


### `GET` /api/v1/internal/savers/orders/{publicId}/status

C10 polling: live status and whether the caller can swipe now (CONTRACT C.4)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |
| `publicId` | path | yes | string |


### `GET` /api/v1/internal/savers/payment-methods

Account: the consumer’s saved cards (R-ORD-09). Not paginated (CONTRACT §C)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |


### `DELETE` /api/v1/internal/savers/payment-methods/{id}

Account: remove a saved card (only the caller’s own)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |
| `id` | path | yes | string |


### `POST` /api/v1/internal/savers/sites/batch

C15 favourites: names and live offer counts for up to 100 shops

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteRefs` | `string[]` | yes | min 1 item(s), max 100 items |
| `lat` | `number` | no | — |
| `lng` | `number` | no | — |


### `GET` /api/v1/internal/savers/sites/{siteRef}

C15 shop detail and its live offers (ending soonest first)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |
| `siteRef` | path | yes | string |
| `lat` | query | no | number |
| `lng` | query | no | number |
| `page` | query | no | number |
| `pageSize` | query | no | number |


### `POST` /api/v1/internal/savers/uploads/presign

Presigned S3 PUT for one issue photo (5 minutes); private to the consumer

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `X-Saveful-Key-Id` | header | yes | string |
| `X-Saveful-Timestamp` | header | yes | string |
| `X-Saveful-Nonce` | header | yes | string |
| `X-Saveful-Signature` | header | yes | string |
| `X-Saveful-Consumer` | header | no | string |
| `X-Saveful-Consumer-Name` | header | no | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `contentType` | `string` | yes | max length 100 |


## Savers internal analytics (india-web)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/internal/analytics/savers/businesses` | Bearer | Business funnel and retention (brief §25) |
| `GET` | `/api/v1/internal/analytics/savers/by-market` | Bearer | One row per market, in its currency and timezone |
| `GET` | `/api/v1/internal/analytics/savers/export.csv` | Bearer | CSV of one section (UTF-8 BOM, filter comment line); the same numbers as the JSON |
| `GET` | `/api/v1/internal/analytics/savers/kpis` | Bearer | D04 KPI row: per-currency sales, change vs previous period, Saveful net revenue, donated; global counts |
| `GET` | `/api/v1/internal/analytics/savers/order-outcomes` | Bearer | Orders by final outcome in the period (counts) and gift / nominee share |
| `GET` | `/api/v1/internal/analytics/savers/purchasers` | Bearer | Purchasers with a sold order in the period (consumerRef only), by consumerRef; paginated (≤ 500) |
| `GET` | `/api/v1/internal/analytics/savers/sales-series` | Bearer | Sales and sold orders per day/week/month bucket and currency (every bucket, zeros included) |


### `GET` /api/v1/internal/analytics/savers/businesses

Business funnel and retention (brief §25)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `from` | query | no | string |
| `to` | query | no | string |
| `markets` | query | no | string[] |
| `businessTypes` | query | no | CAFE_RESTAURANT | BAKERY | CATERER | GROCERY_STORE | FOOD_TRUCK | CATERING_SERVICE | HOTEL | WEDDING_VENUE | CLOUD_KITCHEN | FARM | PRODUCE_MARKET_GARDEN | LIVESTOCK_FARM | MIXED_FARM | ORCHARD | PROCESSING_FACILITY | OTHER[] |
| `categories` | query | no | string[] |
| `granularity` | query | no | day | week | month |
| `page` | query | no | number |
| `pageSize` | query | no | number |


### `GET` /api/v1/internal/analytics/savers/by-market

One row per market, in its currency and timezone

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `from` | query | no | string |
| `to` | query | no | string |
| `markets` | query | no | string[] |
| `businessTypes` | query | no | CAFE_RESTAURANT | BAKERY | CATERER | GROCERY_STORE | FOOD_TRUCK | CATERING_SERVICE | HOTEL | WEDDING_VENUE | CLOUD_KITCHEN | FARM | PRODUCE_MARKET_GARDEN | LIVESTOCK_FARM | MIXED_FARM | ORCHARD | PROCESSING_FACILITY | OTHER[] |
| `categories` | query | no | string[] |
| `granularity` | query | no | day | week | month |
| `page` | query | no | number |
| `pageSize` | query | no | number |


### `GET` /api/v1/internal/analytics/savers/export.csv

CSV of one section (UTF-8 BOM, filter comment line); the same numbers as the JSON

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `from` | query | no | string |
| `to` | query | no | string |
| `markets` | query | no | string[] |
| `businessTypes` | query | no | CAFE_RESTAURANT | BAKERY | CATERER | GROCERY_STORE | FOOD_TRUCK | CATERING_SERVICE | HOTEL | WEDDING_VENUE | CLOUD_KITCHEN | FARM | PRODUCE_MARKET_GARDEN | LIVESTOCK_FARM | MIXED_FARM | ORCHARD | PROCESSING_FACILITY | OTHER[] |
| `categories` | query | no | string[] |
| `granularity` | query | no | day | week | month |
| `page` | query | no | number |
| `pageSize` | query | no | number |
| `section` | query | yes | kpis | sales-series | order-outcomes | by-market | businesses | purchasers |


### `GET` /api/v1/internal/analytics/savers/kpis

D04 KPI row: per-currency sales, change vs previous period, Saveful net revenue, donated; global counts

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `from` | query | no | string |
| `to` | query | no | string |
| `markets` | query | no | string[] |
| `businessTypes` | query | no | CAFE_RESTAURANT | BAKERY | CATERER | GROCERY_STORE | FOOD_TRUCK | CATERING_SERVICE | HOTEL | WEDDING_VENUE | CLOUD_KITCHEN | FARM | PRODUCE_MARKET_GARDEN | LIVESTOCK_FARM | MIXED_FARM | ORCHARD | PROCESSING_FACILITY | OTHER[] |
| `categories` | query | no | string[] |
| `granularity` | query | no | day | week | month |
| `page` | query | no | number |
| `pageSize` | query | no | number |


### `GET` /api/v1/internal/analytics/savers/order-outcomes

Orders by final outcome in the period (counts) and gift / nominee share

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `from` | query | no | string |
| `to` | query | no | string |
| `markets` | query | no | string[] |
| `businessTypes` | query | no | CAFE_RESTAURANT | BAKERY | CATERER | GROCERY_STORE | FOOD_TRUCK | CATERING_SERVICE | HOTEL | WEDDING_VENUE | CLOUD_KITCHEN | FARM | PRODUCE_MARKET_GARDEN | LIVESTOCK_FARM | MIXED_FARM | ORCHARD | PROCESSING_FACILITY | OTHER[] |
| `categories` | query | no | string[] |
| `granularity` | query | no | day | week | month |
| `page` | query | no | number |
| `pageSize` | query | no | number |


### `GET` /api/v1/internal/analytics/savers/purchasers

Purchasers with a sold order in the period (consumerRef only), by consumerRef; paginated (≤ 500)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `from` | query | no | string |
| `to` | query | no | string |
| `markets` | query | no | string[] |
| `businessTypes` | query | no | CAFE_RESTAURANT | BAKERY | CATERER | GROCERY_STORE | FOOD_TRUCK | CATERING_SERVICE | HOTEL | WEDDING_VENUE | CLOUD_KITCHEN | FARM | PRODUCE_MARKET_GARDEN | LIVESTOCK_FARM | MIXED_FARM | ORCHARD | PROCESSING_FACILITY | OTHER[] |
| `categories` | query | no | string[] |
| `granularity` | query | no | day | week | month |
| `page` | query | no | number |
| `pageSize` | query | no | number |


### `GET` /api/v1/internal/analytics/savers/sales-series

Sales and sold orders per day/week/month bucket and currency (every bucket, zeros included)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `from` | query | no | string |
| `to` | query | no | string |
| `markets` | query | no | string[] |
| `businessTypes` | query | no | CAFE_RESTAURANT | BAKERY | CATERER | GROCERY_STORE | FOOD_TRUCK | CATERING_SERVICE | HOTEL | WEDDING_VENUE | CLOUD_KITCHEN | FARM | PRODUCE_MARKET_GARDEN | LIVESTOCK_FARM | MIXED_FARM | ORCHARD | PROCESSING_FACILITY | OTHER[] |
| `categories` | query | no | string[] |
| `granularity` | query | no | day | week | month |
| `page` | query | no | number |
| `pageSize` | query | no | number |


## Savers issues

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/savers/issues` | Bearer | B24 issues of the sites in reach, newest first; paginated |
| `POST` | `/api/v1/savers/issues/{id}/accept-refund` | Bearer | B24 "Accept refund" of Saveful's proposal: AWAITING_BUSINESS → AWAITING_ADMIN; Saveful pays it when resolving. A repeat returns the issue |
| `POST` | `/api/v1/savers/issues/{id}/reply` | Bearer | B24 "Send reply": OPEN or AWAITING_BUSINESS → AWAITING_ADMIN; emits savers.issue.updated |


### `GET` /api/v1/savers/issues

B24 issues of the sites in reach, newest first; paginated

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `status` | query | no | OPEN | RESOLVED |
| `siteId` | query | no | number |
| `page` | query | no | number |
| `pageSize` | query | no | number |


### `POST` /api/v1/savers/issues/{id}/accept-refund

B24 "Accept refund" of Saveful's proposal: AWAITING_BUSINESS → AWAITING_ADMIN; Saveful pays it when resolving. A repeat returns the issue

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |


### `POST` /api/v1/savers/issues/{id}/reply

B24 "Send reply": OPEN or AWAITING_BUSINESS → AWAITING_ADMIN; emits savers.issue.updated

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `message` | `string` | yes | max length 1000 |


## Savers listings

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/savers/listings` | Bearer | B09 listings by tab (ACTIVE incl. partially sold, SCHEDULED, PAUSED, SOLD_OUT, ENDED, DRAFT) |
| `POST` | `/api/v1/savers/listings` | Bearer | Create a draft (B05/B06). Fields left out are taken from productId |
| `POST` | `/api/v1/savers/listings/bulk` | Bearer | S14b bulk list: saved products, one window, per-row price/qty/food date; each row published or not at all |
| `POST` | `/api/v1/savers/listings/estimate` | Bearer | Saving and "You receive about" for B06A/B06C (SPEC §5.3). No write |
| `GET` | `/api/v1/savers/listings/{id}` | Bearer | B10 listing detail with sold / reserved / withdrawn / remaining and derivedStatus |
| `PATCH` | `/api/v1/savers/listings/{id}` | Bearer | B10 Save Changes: price and quantity once published (R-LST-30); any field while a draft |
| `POST` | `/api/v1/savers/listings/{id}/close` | Bearer | B16 No Longer Available: takes the food off, ends the listing, records the outcome. No-show units join only with noShowUnitsConfirmed: true, after the remaining units. |
| `POST` | `/api/v1/savers/listings/{id}/confirm` | Bearer | S14a: confirm a draft generated by a recurring rule (publishes it, same rules as publish) |
| `POST` | `/api/v1/savers/listings/{id}/donate` | Bearer | B16 Donate now (R-CON-01): creates a Saveful Connect listing for charities. No-show units join only with noShowUnitsConfirmed: true, after the remaining units. |
| `POST` | `/api/v1/savers/listings/{id}/duplicate` | Bearer | Copy into a new draft (SPEC §5.8); edit the times before publishing |
| `POST` | `/api/v1/savers/listings/{id}/pause` | Bearer | Pause: hidden from customers, paid orders stay (R-LST-31) |
| `POST` | `/api/v1/savers/listings/{id}/publish` | Bearer | Publish a draft (B07A/B07B): LIVE now or SCHEDULED until availableFrom |
| `POST` | `/api/v1/savers/listings/{id}/relist` | Bearer | B16 List again on Savers (R-LST-22): new listing, published at once with a fresh declaration. No-show units join only with noShowUnitsConfirmed: true, after the remaining units. |
| `GET` | `/api/v1/savers/listings/{id}/remaining` | Bearer | B16: what is left and what can be done with it (SPEC §10.1) |
| `POST` | `/api/v1/savers/listings/{id}/resume` | Bearer | Resume: re-checks activation, window and use-by (R-LST-31) |
| `POST` | `/api/v1/savers/listings/{id}/withdraw-unsold` | Bearer | Withdraw unsold food (R-LST-32): remaining → 0, reservations honoured |


### `GET` /api/v1/savers/listings

B09 listings by tab (ACTIVE incl. partially sold, SCHEDULED, PAUSED, SOLD_OUT, ENDED, DRAFT)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | query | no | number |
| `tab` | query | no | DRAFT | ACTIVE | SCHEDULED | PAUSED | SOLD_OUT | ENDED |
| `page` | query | no | number |
| `pageSize` | query | no | number |


### `POST` /api/v1/savers/listings

Create a draft (B05/B06). Fields left out are taken from productId

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | no | max length 120 |
| `description` | `string` | no | max length 1000 |
| `categoryKey` | `SANDWICHES_WRAPS | BAKERY | FRUIT_VEG | DAIRY_EGGS | MEAT_SEAFOOD | PREPARED_MEALS | PANTRY | DRINKS | OTHER` | no | — |
| `foodType` | `READY_TO_EAT | INGREDIENT | MIXED` | no | — |
| `imageUrl` | `string (uri)` | no | max length 2048 |
| `allergens` | `string[]` | no | max 30 items |
| `mayContainAllergens` | `boolean` | no | — |
| `dietary` | `VEGETARIAN | VEGAN | GLUTEN_FREE | DAIRY_FREE | HALAL[]` | no | max 10 items |
| `typicalContents` | `string[]` | no | max 20 items |
| `storage` | `AMBIENT | CHILLED | FROZEN` | no | — |
| `instructions` | `string` | no | max length 500 |
| `referencePriceMinor` | `number` | no | min 1, max 10000000 |
| `saverPriceMinor` | `number` | no | max 10000000 |
| `quantityTotal` | `number` | no | min 1, max 999 |
| `maxPerCustomer` | `number` | no | min 1, max 999 |
| `availableFrom` | `string (date-time)` | no | — |
| `collectionStart` | `string (date-time)` | no | — |
| `collectionEnd` | `string (date-time)` | no | — |
| `foodDateType` | `USE_BY | BEST_BEFORE | NOT_APPLICABLE` | no | — |
| `foodDate` | `string` | no | — |
| `foodDateTime` | `string` | no | — |
| `batchNumber` | `string` | no | max length 64 |
| `saveAsProduct` | `boolean` | no | — |
| `siteId` | `number` | yes | min 1 |
| `productId` | `string` | no | max length 40 |
| `kind` | `BAG | ITEM` | yes | — |


### `POST` /api/v1/savers/listings/bulk

S14b bulk list: saved products, one window, per-row price/qty/food date; each row published or not at all

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `Idempotency-Key` | header | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteId` | `number` | yes | min 1 |
| `collectionStart` | `string (date-time)` | yes | — |
| `collectionEnd` | `string (date-time)` | yes | — |
| `items` | `SaversBulkListingItemDto[]` | yes | min 1 item(s), max 50 items |
| `items[].productId` | `string` | yes | max length 40 |
| `items[].saverPriceMinor` | `number` | yes | max 10000000 |
| `items[].referencePriceMinor` | `number` | yes | min 1, max 10000000 |
| `items[].quantityTotal` | `number` | yes | min 1, max 999 |
| `items[].foodDateType` | `USE_BY | BEST_BEFORE | NOT_APPLICABLE` | yes | — |
| `items[].foodDate` | `string` | no | — |
| `declarationAccepted` | `boolean` | yes | — |
| `termsVersion` | `string` | yes | max length 64 |


### `POST` /api/v1/savers/listings/estimate

Saving and "You receive about" for B06A/B06C (SPEC §5.3). No write

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteId` | `number` | yes | min 1 |
| `kind` | `BAG | ITEM` | yes | — |
| `referencePriceMinor` | `number` | yes | min 1, max 10000000 |
| `saverPriceMinor` | `number` | yes | min 0, max 10000000 |


### `GET` /api/v1/savers/listings/{id}

B10 listing detail with sold / reserved / withdrawn / remaining and derivedStatus

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |


### `PATCH` /api/v1/savers/listings/{id}

B10 Save Changes: price and quantity once published (R-LST-30); any field while a draft

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | no | max length 120 |
| `description` | `string` | no | max length 1000 |
| `categoryKey` | `SANDWICHES_WRAPS | BAKERY | FRUIT_VEG | DAIRY_EGGS | MEAT_SEAFOOD | PREPARED_MEALS | PANTRY | DRINKS | OTHER` | no | — |
| `foodType` | `READY_TO_EAT | INGREDIENT | MIXED` | no | — |
| `imageUrl` | `string (uri)` | no | max length 2048 |
| `allergens` | `string[]` | no | max 30 items |
| `mayContainAllergens` | `boolean` | no | — |
| `dietary` | `VEGETARIAN | VEGAN | GLUTEN_FREE | DAIRY_FREE | HALAL[]` | no | max 10 items |
| `typicalContents` | `string[]` | no | max 20 items |
| `storage` | `AMBIENT | CHILLED | FROZEN` | no | — |
| `instructions` | `string` | no | max length 500 |
| `referencePriceMinor` | `number` | no | min 1, max 10000000 |
| `saverPriceMinor` | `number` | no | max 10000000 |
| `quantityTotal` | `number` | no | min 1, max 999 |
| `maxPerCustomer` | `number` | no | min 1, max 999 |
| `availableFrom` | `string (date-time)` | no | — |
| `collectionStart` | `string (date-time)` | no | — |
| `collectionEnd` | `string (date-time)` | no | — |
| `foodDateType` | `USE_BY | BEST_BEFORE | NOT_APPLICABLE` | no | — |
| `foodDate` | `string` | no | — |
| `foodDateTime` | `string` | no | — |
| `batchNumber` | `string` | no | max length 64 |
| `saveAsProduct` | `boolean` | no | — |
| `version` | `number` | yes | min 0 |


### `POST` /api/v1/savers/listings/{id}/close

B16 No Longer Available: takes the food off, ends the listing, records the outcome. No-show units join only with noShowUnitsConfirmed: true, after the remaining units.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `outcome` | `DISCARDED | WITHDRAWN_TO_RETAIL | OTHER` | yes | — |
| `note` | `string` | no | max length 500 |
| `noShowUnitsConfirmed` | `boolean` | no | — |


### `POST` /api/v1/savers/listings/{id}/confirm

S14a: confirm a draft generated by a recurring rule (publishes it, same rules as publish)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `declarationAccepted` | `boolean` | yes | — |
| `termsVersion` | `string` | yes | max length 64 |


### `POST` /api/v1/savers/listings/{id}/donate

B16 Donate now (R-CON-01): creates a Saveful Connect listing for charities. No-show units join only with noShowUnitsConfirmed: true, after the remaining units.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |
| `Idempotency-Key` | header | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `units` | `number` | yes | min 1, max 999 |
| `weightKg` | `number` | no | min 0.001, max 100000 |
| `pickupFrom` | `string (date-time)` | yes | — |
| `pickupBy` | `string (date-time)` | yes | — |
| `declarationAccepted` | `boolean` | yes | — |
| `noShowUnitsConfirmed` | `boolean` | no | — |


### `POST` /api/v1/savers/listings/{id}/duplicate

Copy into a new draft (SPEC §5.8); edit the times before publishing

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |


### `POST` /api/v1/savers/listings/{id}/pause

Pause: hidden from customers, paid orders stay (R-LST-31)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |


### `POST` /api/v1/savers/listings/{id}/publish

Publish a draft (B07A/B07B): LIVE now or SCHEDULED until availableFrom

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `declarationAccepted` | `boolean` | yes | — |
| `termsVersion` | `string` | yes | max length 64 |


### `POST` /api/v1/savers/listings/{id}/relist

B16 List again on Savers (R-LST-22): new listing, published at once with a fresh declaration. No-show units join only with noShowUnitsConfirmed: true, after the remaining units.

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `referencePriceMinor` | `number` | yes | min 1, max 10000000 |
| `saverPriceMinor` | `number` | yes | max 10000000 |
| `quantityTotal` | `number` | yes | min 1 |
| `availableFrom` | `string (date-time)` | no | — |
| `collectionStart` | `string (date-time)` | yes | — |
| `collectionEnd` | `string (date-time)` | yes | — |
| `foodDateType` | `USE_BY | BEST_BEFORE | NOT_APPLICABLE` | yes | — |
| `foodDate` | `string` | no | — |
| `foodDateTime` | `string` | no | — |
| `declarationAccepted` | `boolean` | yes | — |
| `termsVersion` | `string` | yes | max length 64 |
| `noShowUnitsConfirmed` | `boolean` | no | — |


### `GET` /api/v1/savers/listings/{id}/remaining

B16: what is left and what can be done with it (SPEC §10.1)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |


### `POST` /api/v1/savers/listings/{id}/resume

Resume: re-checks activation, window and use-by (R-LST-31)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |


### `POST` /api/v1/savers/listings/{id}/withdraw-unsold

Withdraw unsold food (R-LST-32): remaining → 0, reservations honoured

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |


## Savers modules

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/savers/modules` | Bearer | Module switches per site and the monthly fee from the 1st of next month |
| `PUT` | `/api/v1/savers/modules` | Bearer | Switch modules for the organisation or per site; returns the recalculated preview |


### `GET` /api/v1/savers/modules

Module switches per site and the monthly fee from the 1st of next month

**Auth:** Bearer token required


### `PUT` /api/v1/savers/modules

Switch modules for the organisation or per site; returns the recalculated preview

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `org` | `OrgSwitchesDto` | no | — |
| `org.MFC` | `boolean` | no | — |
| `org.CONNECT` | `boolean` | no | — |
| `org.SAVERS` | `boolean` | no | — |
| `org.SELL_MORE` | `boolean` | no | — |
| `sites` | `SiteSwitchDto[]` | no | max 1000 items |
| `sites[].siteId` | `number` | yes | min 1 |
| `sites[].module` | `MFC | CONNECT | SAVERS | SELL_MORE` | yes | — |
| `sites[].enabled` | `boolean` | yes | — |


## Savers notification preferences

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/savers/notification-preferences` | Bearer | Your channel for each Savers business notification (default PUSH) |
| `PUT` | `/api/v1/savers/notification-preferences` | Bearer | Change your channel for some types; the others are kept |


### `GET` /api/v1/savers/notification-preferences

Your channel for each Savers business notification (default PUSH)

**Auth:** Bearer token required


### `PUT` /api/v1/savers/notification-preferences

Change your channel for some types; the others are kept

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `types` | `object` | yes | — |


## Savers products

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/savers/products` | Bearer | Saved products (B04A bags / B04B items): ORG products plus SITE products in reach |
| `POST` | `/api/v1/savers/products` | Bearer | Create a product (Save for future listings, R-PRD-01) |
| `POST` | `/api/v1/savers/products/import` | Bearer | Import products from CSV; returns a job to poll (rows are validated like POST /savers/products) |
| `GET` | `/api/v1/savers/products/import/{jobId}` | Bearer | Import job progress and row errors |
| `POST` | `/api/v1/savers/products/photos` | Bearer | Presigned S3 upload for a product photo; save the returned url as imageUrl |
| `GET` | `/api/v1/savers/products/{id}` | Bearer | Product details with the one-balance stock panel (B04C, R-PRD-03) |
| `PATCH` | `/api/v1/savers/products/{id}` | Bearer | Edit product details (B04C Save product). Kind, scope and site cannot change |
| `DELETE` | `/api/v1/savers/products/{id}` | Bearer | Archive a product: hidden from lists and details from now on |
| `GET` | `/api/v1/savers/taxonomy` | Bearer | Product taxonomy; allergens follow the market of siteId (or of the organisation) |


### `GET` /api/v1/savers/products

Saved products (B04A bags / B04B items): ORG products plus SITE products in reach

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `kind` | query | no | BAG | ITEM |
| `siteId` | query | no | number |
| `q` | query | no | string |
| `page` | query | no | number |
| `pageSize` | query | no | number |


### `POST` /api/v1/savers/products

Create a product (Save for future listings, R-PRD-01)

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `imageUrl` | `string (uri)` | no | max length 2048 |
| `typicalContents` | `string[]` | no | max 20 items |
| `allergens` | `string[]` | no | max 30 items |
| `mayContainAllergens` | `boolean` | no | — |
| `dietary` | `VEGETARIAN | VEGAN | GLUTEN_FREE | DAIRY_FREE | HALAL[]` | no | max 10 items |
| `storageNotes` | `string` | no | max length 500 |
| `netWeightKg` | `number` | no | min 0.001, max 10000 |
| `itemsPerCarton` | `number` | no | min 1, max 100000 |
| `cartonsPerPallet` | `number` | no | min 1, max 100000 |
| `sku` | `string` | no | max length 64 |
| `gtin` | `string` | no | — |
| `referencePriceMinor` | `number` | no | min 1, max 10000000 |
| `saverPriceMinor` | `number` | no | min 1, max 10000000 |
| `kind` | `BAG | ITEM` | yes | — |
| `scope` | `ORG | SITE` | yes | — |
| `siteId` | `number` | no | min 1 |
| `name` | `string` | yes | max length 120 |
| `description` | `string` | yes | max length 1000 |
| `categoryKey` | `SANDWICHES_WRAPS | BAKERY | FRUIT_VEG | DAIRY_EGGS | MEAT_SEAFOOD | PREPARED_MEALS | PANTRY | DRINKS | OTHER` | yes | — |
| `foodType` | `READY_TO_EAT | INGREDIENT | MIXED` | yes | — |
| `storage` | `AMBIENT | CHILLED | FROZEN` | yes | — |


### `POST` /api/v1/savers/products/import

Import products from CSV; returns a job to poll (rows are validated like POST /savers/products)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `Idempotency-Key` | header | no | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `file` | `string (binary)` | yes | — |
| `siteId` | `integer` | no | — |


### `GET` /api/v1/savers/products/import/{jobId}

Import job progress and row errors

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `jobId` | path | yes | string |


### `POST` /api/v1/savers/products/photos

Presigned S3 upload for a product photo; save the returned url as imageUrl

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `contentType` | `string` | yes | max length 100 |


### `GET` /api/v1/savers/products/{id}

Product details with the one-balance stock panel (B04C, R-PRD-03)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |
| `siteId` | query | no | number |


### `PATCH` /api/v1/savers/products/{id}

Edit product details (B04C Save product). Kind, scope and site cannot change

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `imageUrl` | `string (uri)` | no | max length 2048 |
| `typicalContents` | `string[]` | no | max 20 items |
| `allergens` | `string[]` | no | max 30 items |
| `mayContainAllergens` | `boolean` | no | — |
| `dietary` | `VEGETARIAN | VEGAN | GLUTEN_FREE | DAIRY_FREE | HALAL[]` | no | max 10 items |
| `storageNotes` | `string` | no | max length 500 |
| `netWeightKg` | `number` | no | min 0.001, max 10000 |
| `itemsPerCarton` | `number` | no | min 1, max 100000 |
| `cartonsPerPallet` | `number` | no | min 1, max 100000 |
| `sku` | `string` | no | max length 64 |
| `gtin` | `string` | no | — |
| `referencePriceMinor` | `number` | no | min 1, max 10000000 |
| `saverPriceMinor` | `number` | no | min 1, max 10000000 |
| `name` | `string` | no | max length 120 |
| `description` | `string` | no | max length 1000 |
| `categoryKey` | `SANDWICHES_WRAPS | BAKERY | FRUIT_VEG | DAIRY_EGGS | MEAT_SEAFOOD | PREPARED_MEALS | PANTRY | DRINKS | OTHER` | no | — |
| `foodType` | `READY_TO_EAT | INGREDIENT | MIXED` | no | — |
| `storage` | `AMBIENT | CHILLED | FROZEN` | no | — |


### `DELETE` /api/v1/savers/products/{id}

Archive a product: hidden from lists and details from now on

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |


### `GET` /api/v1/savers/taxonomy

Product taxonomy; allergens follow the market of siteId (or of the organisation)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | query | no | number |


## Savers recalls

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/savers/recalls` | Bearer | Recall a batch at the sites the caller manages (SITE_ADMIN or above). Listings of the batch that have not ended are REMOVED; paid orders with a line of the batch are alerted (outbox savers.recall.issued); those awaiting collection are cancelled with a full refund (reason RECALL). Audited. |


### `POST` /api/v1/savers/recalls

Recall a batch at the sites the caller manages (SITE_ADMIN or above). Listings of the batch that have not ended are REMOVED; paid orders with a line of the batch are alerted (outbox savers.recall.issued); those awaiting collection are cancelled with a full refund (reason RECALL). Audited.

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `batchNumber` | `string` | yes | max length 100 |
| `productId` | `string` | no | max length 100 |
| `reason` | `string` | yes | max length 500 |
| `instructions` | `string` | yes | max length 1000 |


## Savers recurring rules

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/savers/recurring-rules` | Bearer | Recurring rules in reach, newest first |
| `POST` | `/api/v1/savers/recurring-rules` | Bearer | Create a recurring rule; a draft for a window starting within 24 h is generated straight away |
| `GET` | `/api/v1/savers/recurring-rules/{id}` | Bearer | One recurring rule |
| `PATCH` | `/api/v1/savers/recurring-rules/{id}` | Bearer | Change a rule (dates not yet generated). declarationAccepted + termsVersion renews the declaration for 7 days |
| `DELETE` | `/api/v1/savers/recurring-rules/{id}` | Bearer | Delete a rule: no more listings; drafts still awaiting confirmation are removed |


### `GET` /api/v1/savers/recurring-rules

Recurring rules in reach, newest first

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | query | no | number |
| `page` | query | no | number |
| `pageSize` | query | no | number |


### `POST` /api/v1/savers/recurring-rules

Create a recurring rule; a draft for a window starting within 24 h is generated straight away

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `Idempotency-Key` | header | no | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | no | max length 120 |
| `description` | `string` | no | max length 1000 |
| `categoryKey` | `SANDWICHES_WRAPS | BAKERY | FRUIT_VEG | DAIRY_EGGS | MEAT_SEAFOOD | PREPARED_MEALS | PANTRY | DRINKS | OTHER` | no | — |
| `foodType` | `READY_TO_EAT | INGREDIENT | MIXED` | no | — |
| `imageUrl` | `string (uri)` | no | max length 2048 |
| `allergens` | `string[]` | no | max 30 items |
| `mayContainAllergens` | `boolean` | no | — |
| `dietary` | `VEGETARIAN | VEGAN | GLUTEN_FREE | DAIRY_FREE | HALAL[]` | no | max 10 items |
| `typicalContents` | `string[]` | no | max 20 items |
| `storage` | `AMBIENT | CHILLED | FROZEN` | no | — |
| `instructions` | `string` | no | max length 500 |
| `referencePriceMinor` | `number` | no | min 1, max 10000000 |
| `saverPriceMinor` | `number` | no | max 10000000 |
| `quantityTotal` | `number` | no | min 1, max 999 |
| `maxPerCustomer` | `number` | no | min 1, max 999 |
| `foodDateType` | `USE_BY | BEST_BEFORE | NOT_APPLICABLE` | no | — |
| `foodDateTime` | `string` | no | — |
| `siteId` | `number` | yes | min 1 |
| `productId` | `string` | no | max length 40 |
| `kind` | `BAG | ITEM` | yes | — |
| `daysOfWeek` | `MON | TUE | WED | THU | FRI | SAT | SUN[]` | yes | min 1 item(s), max 7 items |
| `windowStartLocal` | `string` | yes | — |
| `windowEndLocal` | `string` | yes | — |
| `availableFromLocal` | `string` | no | — |
| `foodDateOffsetDays` | `number` | no | min 0, max 30 |
| `autoPublish` | `boolean` | no | — |
| `declarationAccepted` | `boolean` | no | — |
| `termsVersion` | `string` | no | max length 64 |
| `active` | `boolean` | no | — |


### `GET` /api/v1/savers/recurring-rules/{id}

One recurring rule

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |


### `PATCH` /api/v1/savers/recurring-rules/{id}

Change a rule (dates not yet generated). declarationAccepted + termsVersion renews the declaration for 7 days

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | no | max length 120 |
| `description` | `string` | no | max length 1000 |
| `categoryKey` | `SANDWICHES_WRAPS | BAKERY | FRUIT_VEG | DAIRY_EGGS | MEAT_SEAFOOD | PREPARED_MEALS | PANTRY | DRINKS | OTHER` | no | — |
| `foodType` | `READY_TO_EAT | INGREDIENT | MIXED` | no | — |
| `imageUrl` | `string (uri)` | no | max length 2048 |
| `allergens` | `string[]` | no | max 30 items |
| `mayContainAllergens` | `boolean` | no | — |
| `dietary` | `VEGETARIAN | VEGAN | GLUTEN_FREE | DAIRY_FREE | HALAL[]` | no | max 10 items |
| `typicalContents` | `string[]` | no | max 20 items |
| `storage` | `AMBIENT | CHILLED | FROZEN` | no | — |
| `instructions` | `string` | no | max length 500 |
| `referencePriceMinor` | `number` | no | min 1, max 10000000 |
| `saverPriceMinor` | `number` | no | max 10000000 |
| `quantityTotal` | `number` | no | min 1, max 999 |
| `maxPerCustomer` | `number` | no | min 1, max 999 |
| `foodDateType` | `USE_BY | BEST_BEFORE | NOT_APPLICABLE` | no | — |
| `foodDateTime` | `string` | no | — |
| `daysOfWeek` | `MON | TUE | WED | THU | FRI | SAT | SUN[]` | no | min 1 item(s), max 7 items |
| `windowStartLocal` | `string` | no | — |
| `windowEndLocal` | `string` | no | — |
| `availableFromLocal` | `string` | no | — |
| `foodDateOffsetDays` | `number` | no | min 0, max 30 |
| `autoPublish` | `boolean` | no | — |
| `declarationAccepted` | `boolean` | no | — |
| `termsVersion` | `string` | no | max length 64 |
| `active` | `boolean` | no | — |


### `DELETE` /api/v1/savers/recurring-rules/{id}

Delete a rule: no more listings; drafts still awaiting confirmation are removed

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |


## Savers site settings

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/savers/sites/{siteId}/settings` | Bearer | Savers defaults for a site (prefill B06): saved values, else the site’s collection hours and instructions |
| `PUT` | `/api/v1/savers/sites/{siteId}/settings` | Bearer | Save Savers defaults (site admin or above). Fields left out are kept; null clears (falls back to the site) |


### `GET` /api/v1/savers/sites/{siteId}/settings

Savers defaults for a site (prefill B06): saved values, else the site’s collection hours and instructions

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |


### `PUT` /api/v1/savers/sites/{siteId}/settings

Save Savers defaults (site admin or above). Fields left out are kept; null clears (falls back to the site)

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `defaultWindowStartLocal` | `string` | no | — |
| `defaultWindowEndLocal` | `string` | no | — |
| `collectionInstructions` | `string` | no | max length 500 |
| `collectionHours` | `object` | no | — |


## Savers statements

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/savers/statements` | Bearer | B.11 monthly statements of the organisation, newest month first; paginated |
| `GET` | `/api/v1/savers/statements/{id}/export.csv` | Bearer | B.11 statement CSV (UTF-8 BOM): one row per order, then a TOTAL row equal to the statement totals |


### `GET` /api/v1/savers/statements

B.11 monthly statements of the organisation, newest month first; paginated

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `from` | query | no | string |
| `to` | query | no | string |
| `page` | query | no | number |
| `pageSize` | query | no | number |


### `GET` /api/v1/savers/statements/{id}/export.csv

B.11 statement CSV (UTF-8 BOM): one row per order, then a TOTAL row equal to the statement totals

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | string |


## Savers store closure

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/savers/sites/{siteId}/close-preview` | Bearer | B10.1 what closing today does: orders refunded, listings paused, the fees charged to you |
| `POST` | `/api/v1/savers/sites/{siteId}/close-today` | Bearer | B10.1 close Savers for today (R-CLS-01): pause today's listings, cancel and refund today's orders; once per site and day |


### `GET` /api/v1/savers/sites/{siteId}/close-preview

B10.1 what closing today does: orders refunded, listings paused, the fees charged to you

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |


### `POST` /api/v1/savers/sites/{siteId}/close-today

B10.1 close Savers for today (R-CLS-01): pause today's listings, cancel and refund today's orders; once per site and day

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |
| `Idempotency-Key` | header | yes | string |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `reason` | `CLOSING_EARLY | RAN_OUT | EMERGENCY | OTHER` | yes | — |
| `note` | `string` | no | max length 500 |


## Sites

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/sites` | Bearer | POST /sites |
| `GET` | `/api/v1/sites/organisation` | Bearer | GET /sites/organisation |
| `PATCH` | `/api/v1/sites/{siteId}` | Bearer | PATCH /sites/:siteId |
| `DELETE` | `/api/v1/sites/{siteId}` | Bearer | DELETE /sites/:siteId/access/:userId |
| `DELETE` | `/api/v1/sites/{siteId}/access/{userId}` | Bearer | Remove access |
| `POST` | `/api/v1/sites/{siteId}/assign-admin` | Bearer | POST /sites/:siteId/assign-admin |
| `POST` | `/api/v1/sites/{siteId}/assign-manager` | Bearer | POST /sites/:siteId/assign-manager |
| `GET` | `/api/v1/sites/{siteId}/details` | Bearer | GET /sites/:siteId/details |
| `GET` | `/api/v1/sites/{siteId}/staff` | Bearer | GET /sites/:siteId/staff |
| `POST` | `/api/v1/sites/{siteId}/staff` | Bearer | POST /sites/:siteId/staff |


### `POST` /api/v1/sites

POST /sites

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteName` | `string` | yes | max length 160 |
| `address` | `string` | yes | — |
| `postcode` | `string` | no | max length 20 |
| `siteCode` | `string` | no | max length 40 |
| `contactName` | `string` | no | max length 120 |
| `contactEmail` | `string (email)` | no | — |
| `phoneNumber` | `string` | no | max length 30 |
| `latitude` | `number` | yes | — |
| `longitude` | `number` | yes | — |
| `collectionDays` | `mon | tue | wed | thu | fri | sat | sun[]` | no | — |
| `collectionStartTime` | `string` | no | — |
| `collectionEndTime` | `string` | no | — |
| `collectionInstructions` | `string` | no | max length 500 |
| `timezone` | `string` | no | max length 80 |
| `groupId` | `number` | no | — |
| `clusterId` | `number` | no | — |
| `territoryId` | `number` | no | — |


### `GET` /api/v1/sites/organisation

GET /sites/organisation

**Auth:** Bearer token required


### `PATCH` /api/v1/sites/{siteId}

PATCH /sites/:siteId

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `siteName` | `string` | no | max length 160 |
| `address` | `string` | no | — |
| `postcode` | `string` | no | max length 20 |
| `siteCode` | `string` | no | max length 40 |
| `contactName` | `string` | no | — |
| `contactEmail` | `string (email)` | no | — |
| `phoneNumber` | `string` | no | — |
| `latitude` | `number` | no | — |
| `longitude` | `number` | no | — |
| `collectionDays` | `mon | tue | wed | thu | fri | sat | sun[]` | no | — |
| `collectionStartTime` | `string` | no | — |
| `collectionEndTime` | `string` | no | — |
| `collectionInstructions` | `string` | no | max length 500 |
| `timezone` | `string` | no | max length 80 |
| `groupId` | `number` | no | — |
| `clusterId` | `number` | no | — |
| `territoryId` | `number` | no | — |


### `DELETE` /api/v1/sites/{siteId}

DELETE /sites/:siteId/access/:userId

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |


### `DELETE` /api/v1/sites/{siteId}/access/{userId}

Remove access

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |
| `userId` | path | yes | number |


### `POST` /api/v1/sites/{siteId}/assign-admin

POST /sites/:siteId/assign-admin

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `userId` | `number` | yes | — |


### `POST` /api/v1/sites/{siteId}/assign-manager

POST /sites/:siteId/assign-manager

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `firstName` | `string` | yes | — |
| `lastName` | `string` | yes | — |
| `email` | `string (email)` | yes | — |
| `password` | `string` | yes | min length 8 |
| `phoneNumber` | `string` | no | — |


### `GET` /api/v1/sites/{siteId}/details

GET /sites/:siteId/details

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |


### `GET` /api/v1/sites/{siteId}/staff

GET /sites/:siteId/staff

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |


### `POST` /api/v1/sites/{siteId}/staff

POST /sites/:siteId/staff

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `siteId` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `firstName` | `string` | yes | — |
| `lastName` | `string` | yes | — |
| `email` | `string (email)` | yes | — |
| `password` | `string` | yes | min length 8 |
| `phoneNumber` | `string` | no | — |


## Stripe Webhook

| Method | Path | Auth | Description |
|---|---|---|---|
| `POST` | `/api/v1/billing/webhook/stripe` | Public | Handle stripe |


### `POST` /api/v1/billing/webhook/stripe

Handle stripe

**Auth:** Public — no token

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `stripe-signature` | header | yes | string |


## Subscriptions

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/v1/subscriptions` | Public | Find all |
| `POST` | `/api/v1/subscriptions` | Bearer | Create |
| `GET` | `/api/v1/subscriptions/available` | Bearer | Plans offered to the caller's organisation type, with module, scope and trial availability. |
| `GET` | `/api/v1/subscriptions/me` | Bearer | What the caller's organisation may do, including which modules (MFC, CONNECT) it holds. |
| `POST` | `/api/v1/subscriptions/module-requests` | Bearer | A site user asks the organisation's admins to add a module (MFC, CONNECT) to the plan. |
| `GET` | `/api/v1/subscriptions/{id}` | Public | Find one |
| `PATCH` | `/api/v1/subscriptions/{id}` | Bearer | Update |
| `DELETE` | `/api/v1/subscriptions/{id}` | Bearer | Remove |


### `GET` /api/v1/subscriptions

Find all

**Auth:** Public — no token


### `POST` /api/v1/subscriptions

Create

**Auth:** Bearer token required

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `name` | `string` | yes | — |
| `displayName` | `string` | yes | — |
| `description` | `string` | no | — |
| `module` | `MFC | CONNECT | COMPLETE` | no | — |
| `scope` | `SINGLE | MULTI | ENTERPRISE` | no | — |
| `trialDays` | `number` | no | min 0 |
| `tagline` | `string` | no | — |
| `closingLine` | `string` | no | — |
| `badge` | `string` | no | — |
| `maxSites` | `number` | no | min 1 |
| `maxUserPerSite` | `number` | no | min 1 |
| `priceMonthly` | `number` | no | min 0 |
| `priceAnnual` | `number` | no | min 0 |
| `priceMonthlyInr` | `number` | no | min 0 |
| `priceAnnualInr` | `number` | no | min 0 |
| `isPerSite` | `boolean` | no | — |
| `contactSalesOnly` | `boolean` | no | — |
| `applicableOrgTypes` | `BUSINESS_SINGLE | BUSINESS_MULTI | CHARITY | CHARITY_SINGLE | CHARITY_MULTI | FARMER_PRODUCER | FARMER_CONSUMER[]` | no | — |
| `features` | `string[]` | yes | — |
| `isMostPopular` | `boolean` | no | — |
| `sortOrder` | `number` | no | — |


### `GET` /api/v1/subscriptions/available

Plans offered to the caller's organisation type, with module, scope and trial availability.

**Auth:** Bearer token required


### `GET` /api/v1/subscriptions/me

What the caller's organisation may do, including which modules (MFC, CONNECT) it holds.

**Auth:** Bearer token required


### `POST` /api/v1/subscriptions/module-requests

A site user asks the organisation's admins to add a module (MFC, CONNECT) to the plan.

**Auth:** Bearer token required


### `GET` /api/v1/subscriptions/{id}

Find one

**Auth:** Public — no token

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |


### `PATCH` /api/v1/subscriptions/{id}

Update

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |

**Request body**

| Field | Type | Required | Constraints |
|---|---|---|---|
| `displayName` | `string` | no | — |
| `description` | `string` | no | — |
| `module` | `MFC | CONNECT | COMPLETE` | no | — |
| `scope` | `SINGLE | MULTI | ENTERPRISE` | no | — |
| `trialDays` | `number` | no | min 0 |
| `tagline` | `string` | no | — |
| `closingLine` | `string` | no | — |
| `badge` | `string` | no | — |
| `maxSites` | `number` | no | min 1 |
| `maxUserPerSite` | `number` | no | min 1 |
| `priceMonthly` | `number` | no | min 0 |
| `priceAnnual` | `number` | no | min 0 |
| `priceMonthlyInr` | `number` | no | min 0 |
| `priceAnnualInr` | `number` | no | min 0 |
| `isPerSite` | `boolean` | no | — |
| `contactSalesOnly` | `boolean` | no | — |
| `applicableOrgTypes` | `BUSINESS_SINGLE | BUSINESS_MULTI | CHARITY | CHARITY_SINGLE | CHARITY_MULTI | FARMER_PRODUCER | FARMER_CONSUMER[]` | no | — |
| `features` | `string[]` | no | — |
| `isMostPopular` | `boolean` | no | — |
| `sortOrder` | `number` | no | — |
| `isActive` | `boolean` | no | — |


### `DELETE` /api/v1/subscriptions/{id}

Remove

**Auth:** Bearer token required

**Parameters**

| Name | In | Required | Type |
|---|---|---|---|
| `id` | path | yes | number |
