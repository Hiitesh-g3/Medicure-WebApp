// Validates req.body against a zod schema and replaces it with the parsed value.
export const validateBody = (schema) => (req, res, next) => {
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({
      message: parsed.error.issues[0]?.message || "Invalid request",
    });
  }
  req.body = parsed.data;
  next();
};
