export default defineComponent({
  props: { repo: { type: "string" } },
  async run({ steps, $ }) {
    const issues = [{ id: 1, title: "Bug report" }, { id: 2, title: "Feature request" }];
    const summary = `${issues.length} open issues in ${this.repo}`;
    $.export("summary", summary);
    return { issues, summary };
  },
});
