const ALLOWED_RIDE_STATUSES = ['pending', 'accepted', 'ongoing', 'completed', 'cancelled'];

const RIDE_STATUS_TRANSITIONS = {
  pending: ['accepted', 'cancelled'],
  accepted: ['ongoing', 'cancelled'],
  ongoing: ['completed'],
  completed: [],
  cancelled: []
};

const isValidRideStatusTransition = (currentStatus, nextStatus) => (
  RIDE_STATUS_TRANSITIONS[currentStatus]?.includes(nextStatus)
);

module.exports = {
  ALLOWED_RIDE_STATUSES,
  isValidRideStatusTransition
};
