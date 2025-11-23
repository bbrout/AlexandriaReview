import React, { useState, useEffect } from "react";
import { apiJson } from "@/lib/api";

const MarketPopOutModal = ({ journalId, onClose }) => {
  const [marketStatus, setMarketStatus] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    async function fetchMarket() {
      setLoading(true);
      try {
        const res = await apiJson(`/api/journals/${journalId}/market-status`, {
          method: "GET",
        });

        if (res.ok) {
          setMarketStatus(res.json);
        } else {
          setError("Failed to fetch market status.");
        }
      } catch (err) {
        setError("Error fetching market data.");
      } finally {
        setLoading(false);
      }
    }

    fetchMarket();
  }, [journalId]);

  return (
    <div className="fixed inset-0 flex items-center justify-center z-50 bg-black bg-opacity-50">
      <div className="bg-white p-6 rounded-lg w-96">
        <h2 className="text-xl mb-4">Market Status</h2>

        {loading && <p>Loading...</p>}
        {error && <p className="text-red-500">{error}</p>}

        {marketStatus && (
          <div className="space-y-4">
            <div>
              <strong>Lowest Ask: </strong>
              {marketStatus.lowestAsk ? (
                <span>{marketStatus.lowestAsk.percent_to_journal}%</span>
              ) : (
                <span>No active asks in the market.</span>
              )}
            </div>

            <div>
              <strong>Highest Bid: </strong>
              {marketStatus.highestBid ? (
                <span>{marketStatus.highestBid.percent_to_journal}%</span>
              ) : (
                <span>No active bids in the market.</span>
              )}
            </div>
          </div>
        )}

        <div className="mt-4">
          <button
            className="bg-blue-600 text-white py-2 px-4 rounded mr-2"
            onClick={onClose}
          >
            Close
          </button>
          <button
            className="bg-green-600 text-white py-2 px-4 rounded"
            onClick={() => window.location.reload()}
          >
            Refresh Market
          </button>
        </div>
      </div>
    </div>
  );
};

export default MarketPopOutModal;
