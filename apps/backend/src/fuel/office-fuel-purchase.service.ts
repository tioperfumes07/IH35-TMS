/**
 * The office fuel-purchase insert. POST /api/v1/fuel/transactions and the Always Track
 * load-file shortfall feed both call this. source is always 'manual': this is not a card swipe.
 * The caller owns the transaction and has already checked the company, the load, and the provider key.
 */
export type OfficeFuelPurchaseInput = {
  operatingCompanyId: string;
  transactionAt: string;
  loadId: string | null;
  driverId: string | null;
  unitId: string | null;
  trailerId: string | null;
  vendorId: string | null;
  fuelCardId: string | null;
  fuelType: string;
  gallons: number | null;
  pricePerGallon: number | null;
  totalCost: number;
  locationCity: string | null;
  locationState: string | null;
  transactionReference: string | null;
  notes: string | null;
  loadExemptionReason: string | null;
  createdByUserId: string;
  sourceDocId: string | null;
  sourceRowHash: string;
  locationId: string | null;
};

type Queryable = {
  query: (sql: string, values?: unknown[]) => Promise<{ rows: Array<{ id?: string }> }>;
};

export async function insertOfficeFuelPurchaseInClientTx(
  client: Queryable,
  input: OfficeFuelPurchaseInput,
): Promise<string | null> {
  const insertRes = await client.query(
    `
      INSERT INTO fuel.fuel_transactions (
        operating_company_id,
        transaction_at,
        purchased_at,
        load_id,
        driver_id,
        unit_id,
        trailer_id,
        vendor_id,
        fuel_card_id,
        fuel_type,
        gallons,
        price_per_gallon,
        total_cost,
        location_city,
        location_state,
        transaction_reference,
        source,
        notes,
        load_required,
        load_exemption_reason,
        created_by_user_id,
        source_doc_id,
        source_row_hash,
        location_id
      )
      VALUES (
        $1::uuid, $2::timestamptz, $2::timestamptz, $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7::uuid, $8::uuid, $9,
        $10, $11, $12, $13, $14, $15, 'manual', $16, $18, $17, $19::uuid, $20::uuid, $21, $22::uuid
      )
      RETURNING id::text AS id
    `,
    [
      input.operatingCompanyId,
      input.transactionAt,
      input.loadId,
      input.driverId,
      input.unitId,
      input.trailerId,
      input.vendorId,
      input.fuelCardId,
      input.fuelType,
      input.gallons,
      input.pricePerGallon,
      input.totalCost,
      input.locationCity,
      input.locationState,
      input.transactionReference,
      input.notes,
      input.loadId ? null : input.loadExemptionReason,
      Boolean(input.loadId),
      input.createdByUserId,
      input.sourceDocId,
      input.sourceRowHash,
      input.locationId,
    ],
  );
  return insertRes.rows[0]?.id ?? null;
}
