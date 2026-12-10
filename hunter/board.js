export function sortBounties(rows, order = "community") {
  return [...rows].sort((a, b) => {
    if (order === "community") {
      const priority =
        Number(b.reward_type === "volunteer") -
        Number(a.reward_type === "volunteer");
      if (priority) return priority;
    }
    return order === "deadline"
      ? Date.parse(a.deadline) - Date.parse(b.deadline)
      : Date.parse(b.created_at) - Date.parse(a.created_at);
  });
}
