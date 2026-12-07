# Loaded automatically by Python inside the sandbox.
# Gives agent code a consistent, clean chart style and an output folder.
import os

os.makedirs("/work/output", exist_ok=True)

try:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    plt.rcParams.update({
        "figure.figsize": (9, 5),
        "figure.dpi": 110,
        "savefig.dpi": 150,
        "savefig.bbox": "tight",
        "axes.spines.top": False,
        "axes.spines.right": False,
        "axes.grid": True,
        "grid.alpha": 0.25,
        "axes.prop_cycle": matplotlib.cycler(color=["#1d5c3a", "#6b9e7f", "#3d3d3b", "#a3a39e", "#c7a24a", "#7a5c99"]),
        "font.size": 10,
    })
except Exception:  # matplotlib is optional at import time
    pass
