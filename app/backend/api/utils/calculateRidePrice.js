const BASE_FARE = 3;
const PRICE_PER_KM = 1.25;
const EXTRA_PASSENGER_FEE = 1.5;

function calculateRidePrice(km, passengerCount) {
  const safeKm = Number(km) || 0;
  const safePassengerCount = Number(passengerCount) || 0;
  const extraPassengers = Math.max(0, safePassengerCount - 1);
  const total = BASE_FARE + (safeKm * PRICE_PER_KM) + (extraPassengers * EXTRA_PASSENGER_FEE);

  return Number(total.toFixed(2));
}

module.exports = calculateRidePrice;
