// Ridge regression with standardised features, solved exactly through a Cholesky factorisation.
// Small and dependency-free: the gaze model has at most a few dozen features and a few hundred
// samples. Deterministic: the same inputs always give the same coefficients.

// Solves A x = b for a symmetric positive-definite A (n x n, array of rows).
export function choleskySolve(A, b) {
  const n = A.length;
  const L = Array.from({ length: n }, () => new Float64Array(n));
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      let s = A[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) {
        if (s <= 0) throw new Error("Matrix is not positive definite");
        L[i][i] = Math.sqrt(s);
      } else L[i][j] = s / L[j][j];
    }
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i][k] * y[k];
    y[i] = s / L[i][i];
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k];
    x[i] = s / L[i][i];
  }
  return Array.from(x);
}

// X: array of rows (n x p), y: array of n targets. lambda is per sample: the penalty is
// lambda * n * |beta|^2, so the same lambda means the same strength whatever the sample count.
// Features with no spread are left at zero weight instead of dividing by zero.
export function fitRidge(X, y, lambda) {
  const n = X.length,
    p = X[0].length;
  const mean = new Array(p).fill(0),
    sd = new Array(p).fill(0);
  for (const row of X) for (let j = 0; j < p; j++) mean[j] += row[j] / n;
  for (const row of X) for (let j = 0; j < p; j++) sd[j] += (row[j] - mean[j]) ** 2 / n;
  for (let j = 0; j < p; j++) sd[j] = Math.sqrt(sd[j]) || 1;
  const yMean = y.reduce((a, b) => a + b, 0) / n;

  const A = Array.from({ length: p }, () => new Array(p).fill(0));
  const b = new Array(p).fill(0);
  const z = new Array(p);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < p; j++) z[j] = (X[i][j] - mean[j]) / sd[j];
    const yc = y[i] - yMean;
    for (let j = 0; j < p; j++) {
      b[j] += z[j] * yc;
      for (let k = 0; k <= j; k++) A[j][k] += z[j] * z[k];
    }
  }
  for (let j = 0; j < p; j++) {
    for (let k = 0; k < j; k++) A[k][j] = A[j][k];
    A[j][j] += lambda * n;
  }
  const coef = choleskySolve(A, b);
  return { coef, intercept: yMean, mean, sd, lambda };
}

export function predictRidge(model, x) {
  let v = model.intercept;
  for (let j = 0; j < x.length; j++) v += (model.coef[j] * (x[j] - model.mean[j])) / model.sd[j];
  return v;
}
