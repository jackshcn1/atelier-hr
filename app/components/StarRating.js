/**
 * A POC's rating.
 *
 * A POC with no rating says so. It used to wear five stars — the number a
 * missing rating defaulted to — which made an unknown one look like the best
 * one on the list, and the list is now ordered by rating.
 *
 * @param {{rating: number|null|undefined, className?: string}} props
 */
export default function StarRating({ rating, className = 'text-amber-500 text-xs' }) {
  if (rating === null || rating === undefined) {
    return <span className="text-gray-400 text-xs">not rated</span>;
  }
  return (
    <span className={className}>
      {'★'.repeat(Math.max(0, rating))}{'☆'.repeat(Math.max(0, 5 - rating))}
    </span>
  );
}
