// Reinsert nonempty guilds at the tail. Within a guild alternate lanes if both are busy.
class FairQueue {
  constructor() { this.guilds = new Map(); this.length = 0; }
  push(id, slow, task) {
    if (!this.guilds.has(id)) this.guilds.set(id, { lanes: [[], []], next: 0 });
    this.guilds.get(id).lanes[Number(!!slow)].push(task);
    this.length++;
  }
  shift() {
    if (!this.length) return;
    const [id, group] = this.guilds.entries().next().value;
    this.guilds.delete(id);
    const lane = group.lanes[group.next].length ? group.next : 1 - group.next;
    const task = group.lanes[lane].shift();
    group.next = 1 - lane;
    if (group.lanes.some((q) => q.length)) this.guilds.set(id, group);
    this.length--;
    return task;
  }
}
module.exports = FairQueue;
