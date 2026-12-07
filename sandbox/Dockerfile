# Isolated Python environment for Fund Accounting agents' code execution.
# Containers run with no network, a read-only root filesystem, all capabilities dropped, a non-root user and
# resource limits (see src/lib/sandbox.ts). Only /work (the run's session folder) and /tmp are writable.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    MPLBACKEND=Agg \
    MPLCONFIGDIR=/tmp/matplotlib \
    HOME=/tmp \
    OPENBLAS_NUM_THREADS=1 \
    OMP_NUM_THREADS=1 \
    MKL_NUM_THREADS=1

RUN pip install --no-cache-dir \
      numpy pandas matplotlib seaborn scipy tabulate openpyxl numpy-financial \
    && python -c "import matplotlib.pyplot, pandas, seaborn, scipy, openpyxl, numpy_financial" \
    && rm -rf /root/.cache

COPY sitecustomize.py /usr/local/lib/python3.12/site-packages/sitecustomize.py

WORKDIR /work
CMD ["sleep", "infinity"]
